import { existsSync } from "node:fs"
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Readable } from "node:stream"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { DatabaseSync } from "node:sqlite"
import { checkBackups } from "./backup-smoke.mjs"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "clio-dsh-"))
const dbPath = path.join(dir, "custom.db")
process.env.CLIO_DB_PATH = dbPath
process.env.DSH_HOME = dir
delete process.env.DEEPSEEK_API_KEY

const host = await import(pathToFileURL(path.join(root, "dist", "host.js")).href)
const plugin = host.default ?? host
if (plugin.name !== "dsh-clio" || typeof plugin.apply !== "function") {
  throw new Error("宿主入口没有导出 apply")
}

let modelWindow = 32000
let localRoute = false
let toolSequence = 0
const scriptedReplies = []
const outputLimits = []
const requestedRoutes = []
const registeredRoutes = []
const ctx = {
  get(name) {
    if (name === "credentials") return { resolve: async () => ({ value: "smoke-fixture" }) }
    return undefined
  },
  deepseekAccount: { getState: async () => ({ status: "signed-out" }) },
  effect(fn) {
    return fn()
  },
  webServer: {
    register(route) {
      registeredRoutes.push(route)
      return () => {}
    },
  },
  llm: {
    listProviders: () => [{ id: "deepseek-account" }, { id: "deepseek-official" }, ...(localRoute ? [{ id: "lmstudio" }] : [])],
    listModels: async (route) => route === "lmstudio"
      ? [{ id: "local-qwen", label: "Local Qwen", contextWindow: 32512 }]
      : [{ id: "deepseek-flash", label: "烟测模型", contextWindow: modelWindow }],
    async *stream({ provider, model, maxTokens, messages, tools }) {
      requestedRoutes.push({ provider, model })
      const scripted = scriptedReplies.shift()
      if (scripted !== undefined) {
        const value = typeof scripted === "function" ? await scripted(messages, tools) : scripted
        if (value && typeof value === "object") {
          for (const text of value.thoughts ?? []) yield { type: "reasoning-delta", text }
          if (value.reply) yield { type: "text-delta", text: value.reply }
          for (const text of value.deltas ?? []) yield { type: "text-delta", text }
          for (const [index, call] of (value.calls ?? (value.name ? [value] : [])).entries()) {
            const argumentsText = call.input ?? JSON.stringify(call.args)
            const id = `native-${++toolSequence}`
            yield {
              type: "tool-call-delta", index, id,
              ...(!call.finalBlock ? { name: call.name } : {}),
              argumentsDelta: argumentsText.slice(0, 15),
            }
            yield {
              type: "tool-call-delta", index,
              ...(call.repeatMetadata ? { id, name: call.name } : {}),
              argumentsDelta: argumentsText.slice(15),
            }
            if (call.finalBlock) {
              yield { type: "block-end", index, block: { type: "tool-call", id, name: call.name, arguments: argumentsText } }
            }
          }
        } else if (value) yield { type: "text-delta", text: value }
        yield { type: "finish", reason: { kind: value?.finish ?? "stop" } }
        return
      }
      outputLimits.push(maxTokens)
      if (outputLimits.length === 1) {
        yield { type: "usage", usage: { inputTokens: 2000, outputTokens: 1400 } }
        yield { type: "finish", reason: { kind: "max-tokens" } }
        return
      }
      yield { type: "text-delta", text: "完成" }
      yield { type: "usage", usage: { inputTokens: 2100, outputTokens: 100 } }
      yield { type: "finish", reason: { kind: "stop" } }
    },
  },
}
plugin.apply(ctx)
// 回归：/clio 路由必须显式要求 DSH 鉴权，且不能再依赖已移除的 connection 服务。
assert.deepEqual(plugin.inject, ["webServer"])
assert.equal(registeredRoutes.length, 1)
assert.equal(registeredRoutes[0].path, "/clio")
assert.equal(registeredRoutes[0].auth, "required")
let handler = host.createHttpHandler()

function readStoredZip(buffer) {
  const entries = new Map()
  let position = 0
  while (position + 30 <= buffer.length && buffer.readUInt32LE(position) === 0x04034b50) {
    const method = buffer.readUInt16LE(position + 8)
    const size = buffer.readUInt32LE(position + 18)
    const nameLength = buffer.readUInt16LE(position + 26)
    const extraLength = buffer.readUInt16LE(position + 28)
    const start = position + 30 + nameLength + extraLength
    assert.equal(method, 0, "docx 测试读取器只接受不压缩的 OOXML 条目")
    assert.ok(start + size <= buffer.length, "OOXML 条目不应超出 ZIP 末尾")
    const name = buffer.subarray(position + 30, position + 30 + nameLength).toString("utf8")
    entries.set(name, buffer.subarray(start, start + size))
    position = start + size
  }
  return entries
}

function call(method, url, body, requestHeaders = body ? { "content-type": "application/json" } : {}) {
  const req = Readable.from(body ? [Buffer.from(body)] : [])
  req.method = method
  req.url = url
  req.headers = requestHeaders
  const chunks = []
  let status = 0
  const headers = {}
  const res = {
    statusCode: 0,
    setHeader(name, value) { headers[name.toLowerCase()] = value },
    write(chunk) { chunks.push(Buffer.from(chunk)); return true },
    end(chunk) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
      status = this.statusCode
    },
    on() {},
    off() {},
    get destroyed() { return false },
    get headersSent() { return false },
  }
  return handler(req, res).then(() => {
    const buffer = Buffer.concat(chunks)
    const text = buffer.toString("utf8")
    return { status: status || res.statusCode, body: text, buffer, headers }
  })
}

try {
  const created = await call("POST", "/clio/api/novels", JSON.stringify({ title: "插件烟测", genre: "仙侠" }))
  if (created.status !== 200 && created.status !== 201) {
    throw new Error(`创建作品失败 ${created.status} ${created.body}`)
  }
  const listed = await call("GET", "/clio/api/novels")
  const payload = JSON.parse(listed.body)
  if (listed.status !== 200 || !Array.isArray(payload.items) || payload.items.length < 1) {
    throw new Error(`书架没有读回来 ${listed.status} ${listed.body}`)
  }
  const novel = payload.items.find((item) => item.title === "插件烟测")
  assert.ok(novel, "书架应包含新建作品")

  // 书架自定义顺序：保存后逐条 sortOrder 落库，未知 id 被忽略，非法 body 被拒绝
  if (payload.items.length < 2) await api("POST", "/novels", { title: "排序陪跑" })
  const orderBefore = (await api("GET", "/novels")).data.items
  assert.ok(orderBefore.length >= 2)
  const reversedIds = [...orderBefore].reverse().map((item) => item.id)
  const savedShelfOrder = await api("POST", "/novels/order", { ids: [...reversedIds, "nov_missing"] })
  assert.equal(savedShelfOrder.status, 200, savedShelfOrder.body)
  const orderAfter = (await api("GET", "/novels")).data.items
  const orderMap = new Map(orderAfter.map((item) => [item.id, item.sortOrder]))
  assert.deepEqual(reversedIds.map((id) => orderMap.get(id)), reversedIds.map((_, index) => index), "自定义顺序应持久化")
  assert.equal((await api("POST", "/novels/order", { ids: "not-an-array" })).status, 400)
  assert.equal((await api("POST", "/novels/order", { ids: [1, 2] })).status, 400)

  // 段落块：建章带正文 → 补 ID → 换序 → 并发保护 → 编辑后投影跟随
  const chapterRes = await api("POST", "/chapters", { novelId: novel.id, title: "段落同步", content: "<p>第一段</p><p>第二段</p><p>第三段</p>" })
  assert.equal(chapterRes.status, 201)
  const syncedChapter = chapterRes.data
  assert.equal(syncedChapter.content, "<p>第一段</p><p>第二段</p><p>第三段</p>", "普通保存不改写正文")

  // 素材池：素材文档 ↔ 画布节点 ↔ 章节联动块，三处共用一份正文
  const materialCreated = await api("POST", `/novels/${novel.id}/materials`, { title: "素材联动", content: "<p>素材原句</p>" })
  assert.equal(materialCreated.status, 201)
  const material = materialCreated.data.material
  assert.equal(material.wordCount, 4)
  assert.equal(materialCreated.data.node.refKind, "material")
  assert.equal(materialCreated.data.node.refId, material.id)
  const linkedChapter = (await api("POST", "/chapters", { novelId: novel.id, title: "素材章", content: "" })).data
  const linkedContent = `<p>章节自有</p><section data-material-id="${material.id}" data-material-title="素材联动"><p>素材原句</p></section>`
  assert.equal((await api("PATCH", `/chapters/${linkedChapter.id}`, { content: linkedContent })).status, 200)
  assert.equal((await api("GET", `/materials/${material.id}`)).data.content, "<p>素材原句</p>", "章节保存回写素材")
  assert.equal((await api("PATCH", `/materials/${material.id}`, { content: "<p>素材改句</p>" })).status, 200)
  const hydrated = await api("GET", `/chapters/${linkedChapter.id}`)
  assert.match(hydrated.data.content, /素材改句/, "章节读取用素材最新正文")
  assert.match(hydrated.data.content, /章节自有/, "章节自有文字不受影响")
  const firstGraph = (await api("GET", `/novels/${novel.id}/graph`)).data
  const firstChapterNode = firstGraph.nodes.find((node) => node.kind === "chapter" && node.refId === linkedChapter.id)
  const firstMaterialNode = firstGraph.nodes.find((node) => node.refKind === "material" && node.refId === material.id)
  assert.ok(firstChapterNode && firstMaterialNode, "素材与章节都应在画布上")
  assert.ok(firstGraph.edges.some((edge) => edge.kind === "order" && edge.from === firstMaterialNode.id && edge.to === firstChapterNode.id), "章节保存后应保留素材到章节的顺序线")

  const secondMaterial = (await api("POST", `/novels/${novel.id}/materials`, { title: "素材二", content: "<p>第二篇</p>" })).data.material
  const reorderedContent = `<p>章节自有</p><section data-material-id="${secondMaterial.id}" data-material-title="素材二"><p>第二篇</p></section><section data-material-id="${material.id}" data-material-title="素材联动"><p>素材改句</p></section>`
  assert.equal((await api("PATCH", `/chapters/${linkedChapter.id}`, { content: reorderedContent })).status, 200)
  const reorderedGraph = (await api("GET", `/novels/${novel.id}/graph`)).data
  const secondNode = reorderedGraph.nodes.find((node) => node.refKind === "material" && node.refId === secondMaterial.id)
  const reorderedFirstNode = reorderedGraph.nodes.find((node) => node.refKind === "material" && node.refId === material.id)
  const reorderedChapterNode = reorderedGraph.nodes.find((node) => node.kind === "chapter" && node.refId === linkedChapter.id)
  const hasEdge = (from, to) => reorderedGraph.edges.some((edge) => edge.kind === "order" && edge.from === from && edge.to === to)
  assert.ok(hasEdge(secondNode.id, reorderedFirstNode.id) && hasEdge(reorderedFirstNode.id, reorderedChapterNode.id), "素材块换序后画布顺序线应跟着重连")
  assert.equal((await api("DELETE", `/materials/${secondMaterial.id}`)).status, 200)
  assert.equal((await api("PATCH", `/materials/${material.id}`, { content: `<section data-material-id="x"></section>` })).status, 400)
  assert.equal((await api("DELETE", `/materials/${material.id}`)).status, 200)
  assert.equal((await api("GET", `/materials/${material.id}`)).status, 404)

  // 独立文档：文档 ↔ 章节联动块双向同步，嵌入保护，重复嵌入与块投影
  const blankDocument = await api("POST", "/documents", {})
  assert.equal(blankDocument.status, 200, blankDocument.body)
  assert.equal(blankDocument.data.title, "未命名文档", "新建文档按钮发送空对象时应创建默认标题的文档")
  assert.equal(blankDocument.data.content, "")
  assert.equal((await api("DELETE", `/documents/${blankDocument.data.id}`)).status, 200)

  const standalone = await api("POST", "/documents", {
    title: "独立文档联动",
    content: `<p data-block-id="stale-id">文档原句</p><p>文档第二段</p>`,
  })
  assert.equal(standalone.status, 200, standalone.body)
  const documentFile = standalone.data
  assert.equal(documentFile.embedCount, 0)
  assert.doesNotMatch(documentFile.content, /data-block-id/, "独立文档不保留章节块 ID")
  const documentList = await api("GET", "/documents")
  assert.equal(documentList.status, 200)
  const listedDocument = documentList.data.items.find(item => item.id === documentFile.id)
  assert.ok(listedDocument, "文档列表应包含新建文档")
  assert.equal(listedDocument.preview, "文档原句 文档第二段")
  assert.equal(listedDocument.content, undefined, "列表不该回传整篇正文")
  assert.equal((await api("POST", "/documents", { content: `<section data-document-id="x"></section>` })).status, 400)
  assert.equal((await api("PATCH", `/documents/${documentFile.id}`, { content: `<section data-document-id="x"></section>` })).status, 400)
  assert.equal((await api("GET", "/documents/doc_missing")).status, 404)

  // 独立文档 AI：不依赖作品/章节，流式上下文来自文档与选中的文字，结果不自动写回。
  let documentAiPrompt = ""
  scriptedReplies.push(async (messages) => {
    documentAiPrompt = JSON.stringify(messages)
    return { reply: "续写只有文档才知道的后话。" }
  })
  const documentAiStream = await call("POST", `/clio/api/documents/${documentFile.id}/ai`, JSON.stringify({
    mode: "continue",
    instruction: "接着写这段",
    documentTitle: "独立文档联动",
    documentText: "<p>未保存的文档最新段落</p>",
    history: [{ role: "user", content: "上一轮对话" }, { role: "assistant", content: "上一轮回复" }],
  }))
  assert.equal(documentAiStream.status, 200, documentAiStream.body)
  const documentAiEvents = documentAiStream.body.split(/\r?\n/).filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6)))
  assert.ok(documentAiEvents.some((event) => event.type === "meta" && event.feature === "continue"), "文档 AI 必须返回同样的 meta 流事件")
  assert.ok(documentAiEvents.some((event) => event.type === "delta" && event.text.includes("文档才知道的后话")), "文档 AI 必须流式返回正文")
  assert.ok(documentAiEvents.some((event) => event.type === "done"), "文档 AI 应以 done 结束")
  assert.match(documentAiPrompt, /未保存的文档最新段落/, "文档 AI 应读取当前编辑器文本而不是数据库旧稿")
  assert.match(documentAiPrompt, /上一轮对话/, "文档 AI 应带入已有对话")
  assert.equal((await api("GET", `/documents/${documentFile.id}`)).data.content, documentFile.content, "AI 结果必须由用户确认后才写入文档")
  for (const [mode, selection] of [
    ["chat", ""], ["expand", "文档原句"], ["polish", "文档原句"], ["deai", "文档原句"],
    ["diagnose", ""], ["plot", ""], ["outline", ""],
  ]) {
    scriptedReplies.push({ reply: `${mode} result` })
    const response = await call("POST", `/clio/api/documents/${documentFile.id}/ai`, JSON.stringify({
      mode, instruction: `${mode} task`, selection, documentText: "<p>一段需要协助的正文</p>",
    }))
    assert.equal(response.status, 200, `${mode}: ${response.body}`)
    assert.ok(response.body.includes(`${mode} result`), `${mode} 模式应返回 AI 结果`)
  }
  assert.equal((await call("POST", `/clio/api/documents/${documentFile.id}/ai`, JSON.stringify({
    mode: "chat", instruction: " ", documentText: documentFile.content,
  }))).status, 400, "空对话应被拒绝")
  assert.equal((await call("POST", `/clio/api/documents/${documentFile.id}/ai`, JSON.stringify({
    mode: "polish", instruction: "润色", documentText: documentFile.content,
  }))).status, 400, "润色任务必须带选中文字")
  assert.equal((await call("POST", `/clio/api/documents/doc_missing/ai`, JSON.stringify({
    mode: "chat", instruction: "hello",
  }))).status, 404)
  assert.equal((await call("POST", `/clio/api/documents/${documentFile.id}/ai`, JSON.stringify({
    mode: "chat", instruction: "x".repeat(13000),
  }))).status, 400, "过长指令应被拒绝")
  scriptedReplies.push({ reply: "下一句只属于这篇文档。" })
  const documentCompleted = await call("POST", `/clio/api/documents/${documentFile.id}/ai/complete`, JSON.stringify({
    tail: "光标前已经写下的文档正文。", maxChars: 120, style: "terse", customStyle: "",
  }))
  assert.equal(documentCompleted.status, 200, documentCompleted.body)
  assert.equal(JSON.parse(documentCompleted.body).text, "下一句只属于这篇文档。")
  assert.equal((await call("POST", `/clio/api/documents/${documentFile.id}/ai/complete`, JSON.stringify({ tail: "短" }))).status, 400)
  assert.equal((await call("POST", "/clio/api/documents/doc_missing/ai/complete", JSON.stringify({ tail: "光标前已经写下的文档正文。" }))).status, 404)

  const documentChapterA = (await api("POST", "/chapters", {
    novelId: novel.id, title: "独立文档联动甲", content: "<p>甲章开头</p><p>甲章结尾</p>",
  })).data
  const documentBlocksA = await api("GET", `/chapters/${documentChapterA.id}/blocks`)
  assert.equal(documentBlocksA.status, 200)
  assert.deepEqual(documentBlocksA.data.blocks.map(block => block.preview), ["甲章开头", "甲章结尾"])
  const insertedAfter = await api("POST", `/chapters/${documentChapterA.id}/documents`, {
    documentId: documentFile.id, position: "after", afterBlockId: documentBlocksA.data.blocks[0].id,
    expectedUpdatedAt: documentBlocksA.data.updatedAt,
  })
  assert.equal(insertedAfter.status, 200, insertedAfter.body)
  assert.equal(insertedAfter.data.document.embedCount, 1, "插入接口应返回最新嵌入数")
  const insertedBlocks = await api("GET", `/chapters/${documentChapterA.id}/blocks`)
  assert.deepEqual(insertedBlocks.data.blocks.map(block => block.type), ["p", "section", "p"])
  assert.deepEqual(insertedBlocks.data.blocks.map(block => block.preview), ["甲章开头", "文档原句文档第二段", "甲章结尾"])
  const documentBlockId = insertedBlocks.data.blocks[1].id
  assert.ok(documentBlockId, "文档联动块必须有可投影的稳定 ID")

  const documentChapterB = (await api("POST", "/chapters", {
    novelId: novel.id, title: "独立文档联动乙", content: "<p>乙章开头</p><p>乙章结尾</p>",
  })).data
  const insertedStart = await api("POST", `/chapters/${documentChapterB.id}/documents`, {
    documentId: documentFile.id, position: "start", expectedUpdatedAt: documentChapterB.updatedAt,
  })
  assert.equal(insertedStart.status, 200, insertedStart.body)
  assert.equal(insertedStart.data.document.embedCount, 2)
  assert.ok(insertedStart.data.chapter.content.startsWith("<section"), "章首插入应位于正文最前")
  assert.equal((await api("POST", `/chapters/${documentChapterB.id}/documents`, {
    documentId: documentFile.id, position: "middle", expectedUpdatedAt: insertedStart.data.chapter.updatedAt,
  })).status, 400)
  assert.equal((await api("POST", `/chapters/${documentChapterB.id}/documents`, {
    documentId: documentFile.id, position: "after", afterBlockId: "block_missing",
    expectedUpdatedAt: insertedStart.data.chapter.updatedAt,
  })).status, 409)

  const linkedA = await api("GET", `/chapters/${documentChapterA.id}`)
  assert.equal(linkedA.status, 200)
  assert.ok(linkedA.data.content.indexOf("甲章开头") < linkedA.data.content.indexOf("文档原句"))
  assert.ok(linkedA.data.content.indexOf("文档原句") < linkedA.data.content.indexOf("甲章结尾"))
  assert.ok(linkedA.data.content.includes(`data-document-id="${documentFile.id}"`))
  const editedInChapter = await api("PATCH", `/chapters/${documentChapterA.id}`, {
    content: linkedA.data.content.replace("文档原句", "甲章里改的句子"),
    expectedUpdatedAt: linkedA.data.updatedAt,
  })
  assert.equal(editedInChapter.status, 200, editedInChapter.body)
  const afterChapterEdit = await api("GET", `/documents/${documentFile.id}`)
  assert.match(afterChapterEdit.data.content, /甲章里改的句子/, "章节修改应回写文档")
  assert.doesNotMatch(afterChapterEdit.data.content, /文档原句/)
  const linkedBAfterChapterEdit = await api("GET", `/chapters/${documentChapterB.id}`)
  assert.match(linkedBAfterChapterEdit.data.content, /甲章里改的句子/, "同文档的其他嵌入章节应同步")

  const docEdited = await api("PATCH", `/documents/${documentFile.id}`, {
    content: "<p>文档第二版</p>", expectedUpdatedAt: afterChapterEdit.data.updatedAt,
  })
  assert.equal(docEdited.status, 200, docEdited.body)
  assert.equal(docEdited.data.embedCount, 2)
  const linkedAAfterDocEdit = await api("GET", `/chapters/${documentChapterA.id}`)
  const linkedBAfterDocEdit = await api("GET", `/chapters/${documentChapterB.id}`)
  assert.match(linkedAAfterDocEdit.data.content, /文档第二版/, "文档修改应同步到章节甲")
  assert.match(linkedBAfterDocEdit.data.content, /文档第二版/, "文档修改应同步到章节乙")
  assert.doesNotMatch(linkedAAfterDocEdit.data.content, /甲章里改的句子/)
  const staleDocEdit = await api("PATCH", `/documents/${documentFile.id}`, {
    content: "<p>过期的草稿</p>", expectedUpdatedAt: afterChapterEdit.data.updatedAt,
  })
  assert.equal(staleDocEdit.status, 409, "独立文档保存必须校验时间戳")
  const blocksAfterEdits = await api("GET", `/chapters/${documentChapterA.id}/blocks`)
  assert.equal(blocksAfterEdits.data.blocks[1].id, documentBlockId, "文档同步后联动块 ID 应保持稳定")

  const embeddedTwice = await api("POST", `/chapters/${documentChapterA.id}/documents`, {
    documentId: documentFile.id, position: "end", expectedUpdatedAt: linkedAAfterDocEdit.data.updatedAt,
  })
  assert.equal(embeddedTwice.status, 200, embeddedTwice.body)
  assert.equal(embeddedTwice.data.document.embedCount, 2, "同一章重复嵌入仍只算一章")
  const docThird = await api("PATCH", `/documents/${documentFile.id}`, {
    content: "<p>文档第三版</p>", expectedUpdatedAt: docEdited.data.updatedAt,
  })
  assert.equal(docThird.status, 200, docThird.body)
  const twiceReader = await api("GET", `/chapters/${documentChapterA.id}`)
  assert.equal(twiceReader.data.content.split("文档第三版").length - 1, 2, "同一章的每个联动块都要刷新")
  assert.equal((await api("DELETE", `/documents/${documentFile.id}`)).status, 409, "正文仍有联动块时不得删除文档")
  const clearA = await api("PATCH", `/chapters/${documentChapterA.id}`, {
    content: "<p>甲章自有收尾</p>", expectedUpdatedAt: twiceReader.data.updatedAt,
  })
  assert.equal(clearA.status, 200, clearA.body)
  assert.equal((await api("GET", `/documents/${documentFile.id}`)).data.embedCount, 1)
  assert.equal((await api("GET", `/documents/${documentFile.id}`)).status, 200, "移除章节引用不会删除文档")
  const latestB = await api("GET", `/chapters/${documentChapterB.id}`)
  const clearB = await api("PATCH", `/chapters/${documentChapterB.id}`, {
    content: "<p>乙章自有收尾</p>", expectedUpdatedAt: latestB.data.updatedAt,
  })
  assert.equal(clearB.status, 200, clearB.body)
  assert.equal((await api("GET", `/documents/${documentFile.id}`)).data.embedCount, 0)
  assert.equal((await api("DELETE", `/documents/${documentFile.id}`)).status, 200)
  assert.equal((await api("GET", `/documents/${documentFile.id}`)).status, 404)

  const blocks0 = await api("GET", `/chapters/${syncedChapter.id}/blocks`)
  assert.equal(blocks0.status, 200)
  assert.deepEqual(blocks0.data.blocks.map(block => block.preview), ["第一段", "第二段", "第三段"])
  const blockIds = blocks0.data.blocks.map(block => block.id)
  assert.equal(new Set(blockIds).size, 3)
  const reordered = await api("POST", `/chapters/${syncedChapter.id}/blocks`, {
    order: [blockIds[2], blockIds[0], blockIds[1]], expectedUpdatedAt: blocks0.data.updatedAt,
  })
  assert.equal(reordered.status, 200, reordered.body)
  assert.deepEqual(reordered.data.blocks.map(block => block.preview), ["第三段", "第一段", "第二段"])
  assert.ok(reordered.data.chapter.content.indexOf("第三段") < reordered.data.chapter.content.indexOf("第一段"))
  assert.match(reordered.data.chapter.content, /data-block-id=/, "换序后正文落成显式段落 ID")
  assert.equal((await api("POST", `/chapters/${syncedChapter.id}/blocks`, {
    order: blockIds, expectedUpdatedAt: blocks0.data.updatedAt,
  })).status, 409, "旧时间戳必须被拒绝")
  assert.equal((await api("POST", `/chapters/${syncedChapter.id}/blocks`, {
    order: ["nope", "nope2", "nope3"], expectedUpdatedAt: reordered.data.chapter.updatedAt,
  })).status, 409, "未知段落必须被拒绝")
  const edited = await api("PATCH", `/chapters/${syncedChapter.id}`, {
    content: "<p>甲</p><p>乙</p>", expectedUpdatedAt: reordered.data.chapter.updatedAt,
  })
  assert.equal(edited.status, 200, edited.body)
  const blocksAfterPatch = (await api("GET", `/chapters/${syncedChapter.id}/blocks`)).data.blocks
  assert.deepEqual(blocksAfterPatch.map(block => block.preview), ["甲", "乙"])
  assert.equal(blocksAfterPatch[0].text, "甲", "段落接口应带完整正文")

  // 素材写入：追加到章末，不覆盖已有段落
  const appended = await api("POST", `/chapters/${syncedChapter.id}/blocks/append`, { text: "第一段新素材。\n\n第二段新素材。" })
  assert.equal(appended.status, 200, appended.body)
  assert.ok(appended.data.chapter.content.startsWith("<p"), "写入应保留原有段落")
  assert.ok(appended.data.chapter.content.indexOf("甲") < appended.data.chapter.content.indexOf("第一段新素材。"), "新素材应追加在章末")
  assert.equal(appended.data.blocks.length, 4, "写入两段后应有四段")
  assert.deepEqual(appended.data.blocks.map(block => block.preview).slice(2), ["第一段新素材。", "第二段新素材。"])

  // 伴写：装配上下文 → 流式正文
  scriptedReplies.push({ reply: "雨落在码头的铁皮上。\n\n老周没有回头。" })
  const composed = await call("POST", "/clio/api/ai/compose", JSON.stringify({ novelId: novel.id, chapterId: syncedChapter.id, instruction: "接着写" }))
  assert.equal(composed.status, 200, composed.body)
  const composeEvents = composed.body.split(/\r?\n/).filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)))
  assert.ok(composeEvents.some(event => event.type === "delta" && event.text.includes("雨落在码头")), "伴写应流式返回正文")
  assert.ok(composeEvents.some(event => event.type === "done"), "伴写应以 done 结束")

  // 行内伴写：给光标前正文，返回一小段续写（同步 JSON）
  scriptedReplies.push({ reply: "「先别急着走。」" })
  const completed = await call("POST", "/clio/api/ai/complete", JSON.stringify({
    novelId: novel.id,
    chapterId: syncedChapter.id,
    tail: "老周把账本摊在石阶上，数了数冒出来的信。",
    maxChars: 120,
    style: "terse",
  }))
  assert.equal(completed.status, 200, completed.body)
  assert.equal(JSON.parse(completed.body).text, "先别急着走。")

  // 正文太短时拒绝
  const tooShort = await call("POST", "/clio/api/ai/complete", JSON.stringify({ novelId: novel.id, tail: "短" }))
  assert.equal(tooShort.status, 400, tooShort.body)

  // 碎片池：录入 → 导入 → 聚类 → 章纲 → 落库
  const fragA = await api("POST", `/novels/${novel.id}/fragments`, { body: "老周在码头发现一封无主信。", tags: ["码头"] })
  assert.equal(fragA.status, 201, fragA.body)
  const imported = await api("POST", `/novels/${novel.id}/fragments/import`, {
    text: "片段一：雨夜送信。\n\n片段二：账本缺页。\n\n片段三：小满撒谎。",
  })
  assert.equal(imported.status, 200, imported.body)
  assert.equal(imported.data.created, 3)
  const fragIds = [fragA.data.id, ...imported.data.items.map((item) => item.id)]
  assert.equal((await api("GET", `/novels/${novel.id}/fragments`)).data.items.length, 4)
  const patchedFrag = await api("PATCH", `/fragments/${fragA.data.id}`, { title: "无主信", status: "used" })
  assert.equal(patchedFrag.data.status, "used")

  scriptedReplies.push({ reply: JSON.stringify({ clusters: [
    { title: "无主信", summary: "老周发现信", characters: ["老周"], places: ["码头"], fragmentIds: [fragIds[0]] },
    { title: "账本与谎言", summary: "缺页与撒谎", characters: ["老周", "小满"], places: ["码头"], fragmentIds: fragIds.slice(1) },
  ] }) })
  const clustered = await api("POST", "/ai/fragments/cluster", { novelId: novel.id, fragmentIds: fragIds })
  assert.equal(clustered.status, 200, clustered.body)
  assert.equal(clustered.data.clusters.length, 2)

  scriptedReplies.push({ reply: JSON.stringify({ title: "空信", volumes: [{ title: "第一卷", chapters: [{
    title: "无主信", summary: "老周查信", goal: "找到寄信人", conflict: "无人承认",
    scenes: [{ title: "码头", summary: "拆信" }], plotPoints: ["发现信"],
  }] }] }) })
  const outlined = await api("POST", "/ai/story/outline", { novelId: novel.id, structureId: "three-act", clusters: clustered.data.clusters })
  assert.equal(outlined.status, 200, outlined.body)
  const applied = await api("POST", `/novels/${novel.id}/outline/apply`, { plan: outlined.data.plan })
  assert.equal(applied.status, 200, applied.body)
  assert.deepEqual(applied.data, { volumes: 1, chapters: 1, scenes: 1 })
  const treeAfterApply = await api("GET", `/novels/${novel.id}/tree`)
  assert.ok(treeAfterApply.data.volumes.some((volume) => volume.chapters.some((chapter) => chapter.title === "无主信")), "章纲应落成真实章节")

  // 画布：节点、顺序线、成环拒绝、分组、删除
  const asNode = (body) => JSON.parse(body)
  const madeA = await call("POST", "/clio/api/nodes", JSON.stringify({ novelId: novel.id, kind: "fragment", title: "甲", body: "第一段", x: 10, y: 20 }))
  assert.equal(madeA.status, 201, madeA.body)
  const nodeA = asNode(madeA.body)
  const madeB = await call("POST", "/clio/api/nodes", JSON.stringify({ novelId: novel.id, kind: "fragment", title: "乙", body: "第二段", x: 300, y: 20 }))
  assert.equal(madeB.status, 201, madeB.body)
  const nodeB = asNode(madeB.body)
  const edge = await call("POST", "/clio/api/nodes/edges", JSON.stringify({ novelId: novel.id, from: nodeA.id, to: nodeB.id, kind: "order" }))
  assert.equal(edge.status, 201, edge.body)
  const cycle = await call("POST", "/clio/api/nodes/edges", JSON.stringify({ novelId: novel.id, from: nodeB.id, to: nodeA.id, kind: "order" }))
  assert.equal(cycle.status, 400, "顺序线成环应被拒绝")
  const graph = JSON.parse((await call("GET", `/clio/api/novels/${novel.id}/graph`)).body)
  assert.ok(graph.nodes.some((node) => node.id === nodeA.id), "画布应返回节点")
  const appliedChapter = treeAfterApply.data.volumes.flatMap((volume) => volume.chapters).find((chapter) => chapter.title === "无主信")
  const chapterNode = graph.nodes.find((node) => node.kind === "chapter" && node.refId === appliedChapter.id)
  assert.ok(chapterNode, "画布应物化出章节节点")
  assert.equal(chapterNode.title, "无主信", "章节节点标题应跟随目录")
  assert.ok(graph.nodes.some((node) => node.kind === "volume"), "画布应物化出卷节点")
  assert.ok(graph.edges.some((item) => item.kind === "order"), "画布应返回顺序线")
  // AI 梳理连线：按结构给素材排序（模型返回的顺序要保留）
  scriptedReplies.push({ reply: JSON.stringify({ order: [{ id: nodeA.id, beat: "开场", rationale: "先给信" }, { id: nodeB.id, beat: "推进", rationale: "再追信" }], summary: "从发现到追查" }) })
  const arranged = await call("POST", "/clio/api/ai/nodes/arrange", JSON.stringify({ novelId: novel.id, nodeIds: [nodeB.id, nodeA.id], structureId: "three-act" }))
  assert.equal(arranged.status, 200, arranged.body)
  assert.equal(JSON.parse(arranged.body).order[0].id, nodeA.id, "应采用模型给的先后")
  assert.equal(JSON.parse(arranged.body).order.length, 2, "每条素材都应出现一次")

  const grouped = await call("PATCH", `/clio/api/nodes/${nodeA.id}`, JSON.stringify({ parentId: nodeB.id }))
  assert.equal(JSON.parse(grouped.body).parentId, nodeB.id, "节点应能挂到分组")
  await call("DELETE", `/clio/api/nodes/edges/${JSON.parse(edge.body).id}`)

  // 导出：Fountain 场景标题 + Obsidian 按章落盘
  const fountain = await call("GET", `/clio/api/export/${novel.id}?format=fountain&scope=book`)
  assert.equal(fountain.status, 200, fountain.body)
  assert.ok(fountain.body.startsWith("Title: "), "Fountain 应有标题页")
  assert.ok(fountain.body.includes("\n. "), "Fountain 每章应有场景标题")

  const vault = path.join(dir, "vault")
  const obsidian = await call("POST", `/clio/api/export/${novel.id}/obsidian`, JSON.stringify({ vaultPath: vault }))
  assert.equal(obsidian.status, 200, obsidian.body)
  const bookDir = path.join(vault, "起笔", novel.title)
  const written = await readdir(bookDir)
  assert.ok(written.includes("索引.md"), "Obsidian 导出应有索引")
  assert.ok(written.filter((name) => name.endsWith(".md")).length >= 2, "Obsidian 导出应每章一个笔记")

  // 文体模板：剧本以「场」为单元，建章即带场景骨架；Fountain 按小节导出
  const scriptedNovel = await api("POST", "/novels", { title: "剧本测试", templateId: "screenplay" })
  assert.equal(scriptedNovel.data.templateId, "screenplay")
  const scene = await api("POST", "/chapters", { novelId: scriptedNovel.data.id, title: "第一场" })
  assert.ok(scene.data.content.includes("场景标题"), "剧本新章应预置场景标题")
  assert.ok(scene.data.content.includes("对白"), "剧本新章应预置对白")
  // 作品文件夹：设定根目录 → 建目录 → 导出正文/素材/整本
  const folderRoot = path.join(tmpdir(), `clio-shelf-${Date.now()}`)
  const patchedRoot = await call("PATCH", "/clio/api/files", JSON.stringify({ root: folderRoot }))
  assert.equal(patchedRoot.status, 200, patchedRoot.body)
  const folder = await call("POST", `/clio/api/novels/${novel.id}/folder`)
  assert.equal(folder.status, 200, folder.body)
  const folderDir = JSON.parse(folder.body).dir
  assert.ok(folderDir.startsWith(folderRoot), "作品文件夹应位于设定的根目录下")
  const folderExport = await call("POST", `/clio/api/novels/${novel.id}/folder/export`)
  assert.equal(folderExport.status, 200, folderExport.body)
  const exported = JSON.parse(folderExport.body)
  assert.ok(exported.files.some((file) => file.startsWith("正文/")), "应导出分章正文")
  assert.ok(exported.files.includes("素材/素材.md"), "应导出素材汇总")
  assert.ok(exported.files.includes("导出/整本.md"), "应导出整本")
  assert.ok(existsSync(path.join(folderDir, "导出", "整本.md")), "整本文件应真实落盘")

  // 独立文档文件：存到共享根目录的「文档」，并支持下载 Markdown / 纯文本。
  const fileDocument = await api("POST", "/documents", {
    title: "文件存储与导出 测试",
    content: '<p>文件里的<strong>第一段</strong></p><p style="text-align: center"><span style="font-family: SimSun, Songti SC, serif; font-size: 14pt">居中宋体段落</span></p><p>Second paragraph.</p>',
  })
  assert.equal(fileDocument.status, 200, fileDocument.body)
  const storedDocument = await call("POST", `/clio/api/documents/${fileDocument.data.id}/file`)
  assert.equal(storedDocument.status, 200, storedDocument.body)
  const storedResult = JSON.parse(storedDocument.body)
  assert.equal(storedResult.dir, path.join(folderRoot, "文档"), "文档存到用户设定的本地文件根目录下")
  assert.equal(storedResult.words, fileDocument.data.wordCount)
  const shortDocumentId = fileDocument.data.id.replace(/^doc_/, "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 8)
  assert.equal(path.basename(storedResult.file), `文件存储与导出 测试-${shortDocumentId}.md`)
  assert.ok(existsSync(storedResult.file), "存到文件必须真实落盘")
  const storedText = await readFile(storedResult.file, "utf8")
  assert.match(storedText, /^---\n/, "本地副本应带可读元数据")
  assert.match(storedText, /^title: "文件存储与导出 测试"$/m)
  assert.match(storedText, /^# 文件存储与导出 测试$/m)
  assert.match(storedText, /\*\*第一段\*\*/)
  assert.match(storedText, /Second paragraph\./)
  const storedAgain = JSON.parse((await call("POST", `/clio/api/documents/${fileDocument.data.id}/file`)).body)
  assert.equal(storedAgain.file, storedResult.file, "同一文档重复存储应覆盖同一副本，不创建重复文件")
  const documentAfterStore = await api("GET", `/documents/${fileDocument.data.id}`)
  assert.equal(documentAfterStore.data.content, fileDocument.data.content, "存储文件不能改写数据库正文")
  assert.equal(documentAfterStore.data.updatedAt, fileDocument.data.updatedAt, "存储文件不应改动文档版本")

  const documentMd = await call("GET", `/clio/api/documents/${fileDocument.data.id}/export?format=md`)
  assert.equal(documentMd.status, 200, documentMd.body)
  assert.match(String(documentMd.headers["content-type"]), /^text\/markdown/)
  assert.match(String(documentMd.headers["content-disposition"]), /^attachment;/)
  assert.match(documentMd.body, /^# 文件存储与导出 测试\n\n/)
  assert.match(documentMd.body, /\*\*第一段\*\*/)
  const documentTxt = await call("GET", `/clio/api/documents/${fileDocument.data.id}/export?format=txt`)
  assert.equal(documentTxt.status, 200, documentTxt.body)
  assert.match(String(documentTxt.headers["content-type"]), /^text\/plain/)
  assert.match(String(documentTxt.headers["content-disposition"]), /^attachment;/)
  assert.ok(documentTxt.body.startsWith("文件存储与导出 测试\n\n"), "纯文本下载应以标题开头")
  assert.ok(documentTxt.body.includes("Second paragraph."))
  assert.doesNotMatch(documentTxt.body, /<\/?(p|strong)>/, "纯文本不能残留 HTML 标签")
  const documentMissingExport = await call("GET", "/clio/api/documents/doc_missing/export?format=md")
  assert.equal(documentMissingExport.status, 404)
  const documentDocx = await call("GET", `/clio/api/documents/${fileDocument.data.id}/export?format=docx`)
  assert.equal(documentDocx.status, 200, documentDocx.body)
  assert.match(String(documentDocx.headers["content-type"]), /^application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document$/)
  assert.match(String(documentDocx.headers["content-disposition"]), /^attachment;.*filename\*=UTF-8''.*\.docx/i)
  const docxEntries = readStoredZip(documentDocx.buffer)
  assert.ok(docxEntries.has("[Content_Types].xml"), "Word 文档应有 content types")
  assert.ok(docxEntries.has("_rels/.rels"), "Word 文档应有根关系")
  const docXml = docxEntries.get("word/document.xml")?.toString("utf8") ?? ""
  assert.match(docXml, /<w:document\b/, "Word 文档应有主文档 XML")
  assert.ok(docXml.includes("居中宋体段落"), "Word 文档应保留正文文字")
  assert.ok(docXml.includes('w:eastAsia="宋体"'), "Word 文档应写入所选字体")
  assert.ok(docXml.includes('<w:sz w:val="28"/>'), "Word 文档应写入所选字号（14pt）")
  assert.ok(docXml.includes('<w:jc w:val="center"/>'), "Word 文档应写入段落对齐")
  assert.ok(docXml.includes("<w:b/>"), "Word 文档应写入粗体格式")
  if (process.platform === "darwin") {
    const docxSample = path.join(dir, "document-formatting-test.docx")
    await writeFile(docxSample, documentDocx.buffer)
    const converted = spawnSync("textutil", ["-convert", "txt", "-stdout", docxSample], { encoding: "utf8" })
    assert.equal(converted.status, 0, converted.stderr || "macOS 无法读取生成的 DOCX")
    assert.ok(converted.stdout.includes("居中宋体段落"), "macOS 的 Word 文档读取器应能读回正文")
  }
  assert.equal((await call("GET", `/clio/api/documents/${fileDocument.data.id}/export?format=pdf`)).status, 400, "不支持的文档导出格式应被拒绝")
  assert.equal((await call("POST", "/clio/api/documents/doc_missing/file")).status, 404)
  assert.equal((await api("DELETE", `/documents/${fileDocument.data.id}`)).status, 200)

  const backup = await call("POST", `/clio/api/novels/${novel.id}/backup`)
  assert.equal(backup.status, 200, backup.body)
  const backupResult = JSON.parse(backup.body)
  assert.equal(backupResult.items.length, 1, "备份后应有一份快照")
  assert.ok(backupResult.file.includes("备份/"), "快照应写进备份文件夹")
  assert.ok(existsSync(backupResult.file), "快照文件应真实存在")
  const backups = await call("GET", `/clio/api/novels/${novel.id}/backup`)
  assert.equal(JSON.parse(backups.body).items.length, 1, "备份列表应能读回")

  const bookVersion = await call("POST", `/clio/api/novels/${novel.id}/versions`, JSON.stringify({ label: "投稿前" }))
  assert.equal(bookVersion.status, 200, bookVersion.body)
  const versionList = await call("GET", `/clio/api/novels/${novel.id}/versions`)
  assert.equal(JSON.parse(versionList.body).items.length, 1, "版本列表应有一份")
  const versionBase = JSON.parse((await call("GET", `/clio/api/chapters/${syncedChapter.id}`)).body).content
  const beforeRestore = await call("PATCH", `/clio/api/chapters/${syncedChapter.id}`, JSON.stringify({ content: "<p>改坏的正文</p>" }))
  assert.equal(beforeRestore.status, 200, beforeRestore.body)
  const restored = await call("POST", `/clio/api/novels/${novel.id}/versions/${encodeURIComponent(JSON.parse(bookVersion.body).id)}/restore`)
  assert.equal(restored.status, 200, restored.body)
  const afterRestore = await call("GET", `/clio/api/chapters/${syncedChapter.id}`)
  assert.equal(JSON.parse(afterRestore.body).content, versionBase, "恢复后正文应回到版本内容")

  // 素材导入：文本文件 → 标题与正文
  const txt = "海边的信\n\n老周把信压在账本下面，潮气还没散。\n\n第二段：他决定等退潮。"
  const fileImport = await call("POST", "/clio/api/materials/file", JSON.stringify({ name: "海边的信.txt", data: Buffer.from(txt, "utf8").toString("base64") }))
  assert.equal(fileImport.status, 200, fileImport.body)
  assert.equal(JSON.parse(fileImport.body).title, "海边的信")
  assert.ok(JSON.parse(fileImport.body).text.includes("他决定等退潮"), "文件正文应读出来")

  // 宣传片模板：镜头表导出
  const promo = await call("POST", "/clio/api/novels", JSON.stringify({ title: "镜头测试", templateId: "promo" }))
  assert.equal(promo.status, 201, promo.body)
  const promoNovel = JSON.parse(promo.body)
  const shotChapter = await call("POST", "/clio/api/chapters", JSON.stringify({
    novelId: promoNovel.id,
    title: "第一场",
    content: "<h2>镜头 1</h2><p>时长：3 秒</p><p>景别：特写</p><p>画面：雨滴砸在铁皮上</p><p>旁白：那年夏天</p><h2>镜头 2</h2><p>时长：5 秒</p><p>画面：空荡的码头</p><p>音乐：低频鼓点</p>",
  }))
  assert.equal(shotChapter.status, 201, shotChapter.body)
  const shotMd = await call("GET", `/clio/api/export/${promoNovel.id}?format=md&scope=book`)
  assert.equal(shotMd.status, 200, shotMd.body)
  assert.ok(shotMd.body.includes("| 镜头 | 时长 | 景别 | 画面 | 旁白/字幕 | 音乐/音效 |"), "镜头表应有表头")
  assert.ok(shotMd.body.includes("| 镜头 1 | 3 秒 | 特写 |"), "镜头行应拆出时长与景别")

  // 单篇开始：散文/公众号/公文不先建「第一章」，而是一篇空白正文（前端创建流程走这条 API）
  const essayNovel = await api("POST", "/novels", { title: "单篇测试", templateId: "essay" })
  const essayChapter = await api("POST", "/chapters", { novelId: essayNovel.data.id, title: "正文", content: "" })
  assert.equal(essayChapter.status, 201, essayChapter.body)
  const essayTree = await api("GET", `/novels/${essayNovel.data.id}/tree?view=full`)
  const essayChapters = [...essayTree.data.volumes.flatMap((volume) => volume.chapters), ...(essayTree.data.looseChapters ?? [])]
  assert.equal(essayChapters.length, 1, "单篇应只有一篇正文")
  assert.equal(essayChapters[0].title, "正文")
  assert.ok(!essayChapters[0].content.includes("<h2>"), "单篇空白页不应预置小节骨架")

  // 自定义模板：建模板 → 用它建书 → 新建单元自动带骨架
  const customTemplate = await api("POST", "/templates", {
    name: "栏目稿",
    unitLabel: "篇",
    groupLabel: "辑",
    exportKind: "document",
    aiGuide: "每篇先给结论，再给三条依据。",
    sections: [{ title: "导语", hint: "一句话结论" }, { title: "正文", hint: "三条依据" }],
  })
  assert.equal(customTemplate.status, 201, customTemplate.body)
  const templateNovel = await api("POST", "/novels", { title: "栏目样刊", templateId: customTemplate.data.item.id })
  const templateChapter = await api("POST", "/chapters", { novelId: templateNovel.data.id, title: "第一篇" })
  assert.ok(templateChapter.data.content.includes("<h2>导语</h2>"), "自定义模板应预置小节骨架")
  assert.ok(templateChapter.data.content.includes("<h2>正文</h2>"), "自定义模板应预置全部小节")

  const docx = await call("GET", `/clio/api/export/${novel.id}/docx`)
  assert.equal(docx.status, 200, docx.body)
  assert.ok(String(docx.headers["content-type"]).includes("wordprocessingml"), "docx 应返回 Word 的 content-type")
  assert.equal(docx.buffer.subarray(0, 2).toString("latin1"), "PK", "docx 应是 ZIP 包")
  const docxPath = path.join(tmpdir(), `clio-smoke-${Date.now()}.docx`)
  await writeFile(docxPath, docx.buffer)
  if (spawnSync("unzip", ["-t", docxPath]).status === 0) {
    const unzipped = spawnSync("unzip", ["-p", docxPath, "word/document.xml"], { encoding: "utf8" })
    assert.ok(unzipped.stdout.includes("w:document"), "docx 应含 word/document.xml")
  }
  await rm(docxPath, { force: true })

  const sceneFountain = await call("GET", `/clio/api/export/${scriptedNovel.data.id}?format=fountain&scope=book`)
  assert.ok(sceneFountain.body.includes("内景 · 老宅堂屋 · 夜"), "Fountain 应把场景标题写成 . 行")

  // 封面：上传 dataURL → 读取文件 → 删除回默认
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
  const cover = await call("POST", `/clio/api/novels/${novel.id}/cover`, JSON.stringify({ image: `data:image/png;base64,${png}` }))
  assert.equal(cover.status, 200, cover.body)
  const coverData = JSON.parse(cover.body)
  assert.ok(coverData.coverKey.startsWith("file:"), "封面应存成 file: 键")
  const coverFile = await call("GET", `/clio/api/covers/${coverData.coverKey.slice(5)}`)
  assert.equal(coverFile.status, 200)
  assert.ok(coverFile.body.length > 0, "封面文件应有内容")
  const coverGone = await call("DELETE", `/clio/api/novels/${novel.id}/cover`)
  assert.equal(JSON.parse(coverGone.body).coverKey, "ink", "删除封面应回默认底色")

  // 素材场：搜集来的素材带来源
  const collected = await call("POST", "/clio/api/nodes", JSON.stringify({ novelId: novel.id, kind: "note", title: "码头来信", body: "信封上的潮气还没干。", source: "book:海边的信" }))
  assert.equal(collected.status, 201, collected.body)
  const collectedGraph = JSON.parse((await call("GET", `/clio/api/novels/${novel.id}/graph`)).body)
  assert.ok(collectedGraph.nodes.some((node) => node.source === "book:海边的信"), "素材应保留来源")

  // 运行日志：客户端可上报，读取接口返回文件路径
  await call("POST", "/clio/api/diagnostics/log", JSON.stringify({ level: "error", scope: "smoke", message: "smoke-log-line" }))
  // @知识：以 mentions 进入上下文
  const knowledge = await call("POST", "/clio/api/knowledge", JSON.stringify({ title: "麦基·鸿沟", body: "故事是生活的比喻，鸿沟出现在期望与结果之间。" }))
  assert.equal(knowledge.status, 201, knowledge.body)
  const contextPreview = await call("POST", "/clio/api/ai/context", JSON.stringify({
    novelId: novel.id,
    mentions: [{ type: "knowledge", id: JSON.parse(knowledge.body).id, label: "麦基·鸿沟" }],
  }))
  assert.equal(contextPreview.status, 200, contextPreview.body)
  assert.ok(JSON.parse(contextPreview.body).text.includes("鸿沟出现在期望与结果之间"), "@知识应进入上下文")

  const logs = await call("GET", "/clio/api/diagnostics/logs?limit=50")
  assert.equal(logs.status, 200, logs.body)
  const logData = JSON.parse(logs.body)
  assert.ok(Array.isArray(logData.entries), "日志接口应返回 entries")
  assert.ok(logData.file.endsWith("clio.log"), "日志文件应落在 clio.log")
  assert.ok(logData.entries.some((entry) => entry.message === "smoke-log-line"), "上报的日志应能读回")

  // 知识库：增改查删，起草可引用
  const knowledgeCreated = await api("POST", "/knowledge", { title: "码头行规", body: "夜班船不鸣笛。", tags: ["设定"], source: "笔记" })
  assert.equal(knowledgeCreated.status, 201, knowledgeCreated.body)
  const knowledgeListed = await api("GET", "/knowledge?q=码头")
  assert.ok(knowledgeListed.data.items.some((entry) => entry.id === knowledgeCreated.data.id), "知识库应能按关键词查到")
  const knowledgePatched = await api("PATCH", `/knowledge/${knowledgeCreated.data.id}`, { body: "夜班船不鸣笛，靠岸先熄灯。" })
  assert.equal(knowledgePatched.status, 200, knowledgePatched.body)
  scriptedReplies.push({ reply: "夜里靠岸先熄灯。" })
  const knowledgeComposed = await call("POST", "/clio/api/ai/compose", JSON.stringify({
    novelId: novel.id, chapterId: syncedChapter.id, instruction: "用这条知识写一段", knowledgeIds: [knowledgeCreated.data.id],
  }))
  assert.equal(knowledgeComposed.status, 200, knowledgeComposed.body)
  assert.ok(knowledgeComposed.body.includes("夜里靠岸"), "起草应带上引用的知识")
  const knowledgeDeleted = await api("DELETE", `/knowledge/${knowledgeCreated.data.id}`)
  assert.equal(knowledgeDeleted.status, 200, knowledgeDeleted.body)

  async function api(method, route, body) {
    const result = await call(method, `/clio/api${route}`, body === undefined ? undefined : JSON.stringify(body))
    return { ...result, data: JSON.parse(result.body) }
  }

  const { data: system } = await api("GET", "/system")
  const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"))
  assert.equal(system.dbPath, dbPath)
  assert.equal(system.version, manifest.version)
  assert.equal((await api("GET", "/novels/%ZZ")).status, 400)
  const providers = await api("GET", "/providers")
  const harness = providers.data.items.find((item) => item.kind === "harness")
  assert.equal(harness.baseUrl, "harness:deepseek-official", "首次初始化应选择有凭据的路由")
  assert.equal(harness.models[0].contextWindow, 32000)
  modelWindow = 64000
  const synced = (await api("GET", "/providers")).data.items.find((item) => item.id === harness.id)
  assert.equal(synced.models[0].contextWindow, 64000)
  const account = providers.data.items.find(item => item.baseUrl === "harness:deepseek-account")
  assert.equal(account.available, false)
  localRoute = true
  const catalogs = await Promise.all([api("GET", "/providers"), api("GET", "/providers")])
  const local = catalogs[0].data.items.find(item => item.baseUrl === "harness:lmstudio")
  assert.equal(local.models[0].contextWindow, 32512)
  assert(local.available)
  for (const catalog of catalogs) {
    assert.deepEqual(catalog.data.items.filter(item => item.baseUrl === "harness:lmstudio").map(item => item.id), [local.id])
  }

  assert.equal((await api("PATCH", "/settings", { defaultContext: { contextBudget: 12000 } })).status, 200)
  assert.equal((await api("PATCH", "/settings", { defaultContext: { contextBudget: 2000001 } })).status, 400)
  const restarted = await import(`${pathToFileURL(path.join(root, "dist", "host.js")).href}?restart`)
  restarted.apply(ctx)
  handler = restarted.createHttpHandler()
  assert.equal((await api("GET", "/settings")).data.defaultContext.contextBudget, 12000)
  assert.equal((await api("GET", "/providers/harness")).data.current, "harness:deepseek-official")

  async function runAgent(maxTokens, expectedError) {
    const result = await call("POST", "/clio/api/ai/agent", JSON.stringify({
      novelId: novel.id, message: "烟测任务", context: { maxTokens },
    }))
    assert.equal(result.status, 200)
    const events = result.body.split(/\r?\n/).filter(line => line.startsWith("data: "))
      .map(line => JSON.parse(line.slice(6)))
    if (expectedError) {
      const run = events.findLast(event => event.type === "agent")?.run
      assert.equal(run?.status, "error")
      assert.equal(run?.error, expectedError)
    }
    return events.findLast(event => event.type === "done")?.usage
  }
  const usage = await runAgent(3000)
  assert.deepEqual(outputLimits, [3000, 3000])
  assert.equal(usage.totalTokens, 5600, "截断的调用也应计入用量")
  await runAgent(1000)
  assert.deepEqual(outputLimits, [3000, 3000, 1000])
  const localSelection = { providerId: local.id, model: "local-qwen" }
  assert.equal((await api("PATCH", "/settings", { models: { chat: localSelection, prose: localSelection } })).status, 200)
  scriptedReplies.push("Local route")
  await runAgent(1000)
  assert.deepEqual(requestedRoutes.at(-1), { provider: "lmstudio", model: "local-qwen" })
  localRoute = false
  const requestsBeforeRemoval = requestedRoutes.length
  await runAgent(1000, "宿主没有注册当前路由")
  assert.equal(requestedRoutes.length, requestsBeforeRemoval, "路由移除后不能向失效路由或其他模型发请求")
  const unavailableLocal = (await api("GET", "/providers")).data.items.find(item => item.id === local.id)
  assert.equal(unavailableLocal.available, false)
  localRoute = true
  assert.equal((await api("GET", "/providers")).data.items.find(item => item.id === local.id).available, true)
  scriptedReplies.push("Local route restored")
  await runAgent(1000)
  assert.deepEqual(requestedRoutes.at(-1), { provider: "lmstudio", model: "local-qwen" })
  const officialSelection = { providerId: harness.id, model: "deepseek-flash" }
  assert.equal((await api("PATCH", "/settings", { models: { chat: officialSelection, prose: officialSelection } })).status, 200)
  assert.equal((await api("GET", "/providers/harness")).data.current, "harness:deepseek-official")

  const novelId = novel.id
  const tool = (name, args) => ({ name, args })
  const reply = "Done"
  const replaceSelection = (id, text) => JSON.stringify({ replacements: [{ id, text }] })
  async function agentRun(message, replies, context = {}, inspectEvents) {
    scriptedReplies.push(...replies.map(script => async (messages, tools) => {
      const value = typeof script === "function" ? await script(messages, tools) : script
      if (!value || typeof value !== "object" || !value.args) return value
      if (["write", "edit_prose", "delete", "split_chapter", "move_chapter", "rename_chapter", "delete_chapter", "merge_chapters", "move_chapter_blocks", "organize_chapters"].includes(value.name)) {
        return { ...value, args: { reason: message, ...value.args } }
      }
      return value
    }))
    const result = await call("POST", "/clio/api/ai/agent", JSON.stringify({ novelId, message, ...context }))
    assert.equal(result.status, 200)
    assert.equal(scriptedReplies.length, 0)
    const events = result.body.split(/\r?\n/).filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice(6)))
    inspectEvents?.(events)
    return events.findLast((event) => event.type === "agent").run
  }
  const apply = (run, changes) => api("POST", `/ai/agent/${run.id}/apply`, { novelId, selections: changes.map(({ id }) => ({ id })) })
  const createPlace = async (name, parentId) =>
    (await api("POST", "/locations", { novelId, name, kind: "town", parentId })).data
  const oldParent = await createPlace("旧港")
  const newParent = await createPlace("新港")
  const linkedPlace = await createPlace("渡口", oldParent.id)
  const linkedRun = await agentRun("Move the ferry stop to the new harbor", [
    tool("read", { kind: "location", id: linkedPlace.id }),
    tool("write", { items: [{ kind: "location", id: linkedPlace.id, fields: { parentId: newParent.id } }] }),
    reply,
  ])
  const expectedLinks = { [`location:${oldParent.id}`]: "旧港", [`location:${newParent.id}`]: "新港" }
  assert.deepEqual(linkedRun.linkTitles, expectedLinks)
  assert.equal(linkedRun.changes[0].after.parentId, newParent.id)
  const runRoute = `/ai/agent/${linkedRun.id}?novelId=${novelId}`
  const clearLinkSnapshot = () => {
    const db = new DatabaseSync(dbPath)
    try {
      db.prepare("UPDATE agent_runs SET data = json_remove(data, '$.linkTitles') WHERE id = ?").run(linkedRun.id)
    } finally {
      db.close()
    }
  }
  clearLinkSnapshot()
  assert.deepEqual((await api("GET", runRoute)).data.linkTitles, expectedLinks)
  const appliedLink = await apply(linkedRun, linkedRun.changes)
  assert.equal(appliedLink.status, 200)
  assert.deepEqual(appliedLink.data.linkTitles, expectedLinks)
  assert.equal((await api("GET", `/locations/${linkedPlace.id}`)).data.parentId, newParent.id)
  assert.equal((await api("DELETE", `/locations/${oldParent.id}`)).status, 200)
  assert.deepEqual((await api("GET", runRoute)).data.linkTitles, expectedLinks)
  clearLinkSnapshot()
  assert.deepEqual((await api("GET", runRoute)).data.linkTitles, { [`location:${newParent.id}`]: "新港" })
  const withoutThoughts = await agentRun("Reply without reasoning", [{ deltas: ["First chunk.", "\n\nSecond chunk."] }], {}, events => {
    assert.deepEqual(events.filter(event => event.type === "agent-thinking").map(event => event.phase), ["start", "end"])
    const first = events.findIndex(event => event.type === "delta")
    const summary = events.findIndex(event => event.type === "agent" && event.run.answering)
    assert(first > 0 && summary > first, "Reply chunks must precede the completed answer")
    assert.deepEqual(events.slice(first, summary).filter(event => event.type === "delta").map(event => event.text), [
      "First chunk.", "\n\nSecond chunk.",
    ])
  })
  assert.equal(withoutThoughts.status, "complete")
  assert.equal(withoutThoughts.thoughts, undefined)
  assert.equal(withoutThoughts.summary, "First chunk.\n\nSecond chunk.")
  const interruptedThought = await agentRun("Stop in the middle of reasoning", [
    { thoughts: ["Partial thought"], finish: "aborted" },
  ], {}, events => {
    assert.deepEqual(events.filter(event => event.type === "agent-thinking").map(event => event.phase), ["start", "delta"])
  })
  assert.equal(interruptedThought.status, "aborted")
  assert.deepEqual(interruptedThought.thoughts.map(thought => thought.text), ["Partial thought"])
  assert.deepEqual(interruptedThought.changes, [])

  const retriedThought = await agentRun("Retry after a truncated model response", [
    { thoughts: ["First attempt"], deltas: ["Interrupted reply"], finish: "max-tokens" },
    { thoughts: ["Second attempt"], reply },
  ], {}, events => {
    const interrupted = events.findIndex(event => event.type === "delta" && event.text === "Interrupted reply")
    const next = events.findIndex((event, index) => index > interrupted && event.type === "agent-thinking")
    assert(interrupted >= 0 && next > interrupted)
    assert.equal(events[next].phase, "start")
  })
  assert.equal(retriedThought.status, "complete")
  assert.deepEqual(retriedThought.thoughts.map(thought => thought.text), ["First attempt", "Second attempt"])
  assert.equal(retriedThought.summary, reply)
  const batch = await agentRun("Create a character and a location card.", [
    { ...tool("write", { items: [
      { kind: "character", fields: { name: "Batch character", role: "ferrymaster" } },
      { kind: "location", fields: { name: "Batch pier", kind: "building" } },
    ] }), repeatMetadata: true },
    (messages) => {
      const result = messages.findLast(message => message.role === "tool")
      const original = messages.findLast(message => message.role === "assistant").content.find(part => part.type === "tool-call")
      assert.equal(original.name, "write", "重复的工具名元数据不能拼进工具名")
      assert.equal(result.toolCallId, original.id)
      const receipt = JSON.parse(result.content[0].text)
      assert.deepEqual(receipt.items.map(item => [item.title, item.ok]), [["Batch character", false], ["Batch pier", true]])
      assert.equal(receipt.items[0].error.fields[0].path, "fields.role")
      return { ...tool("write", { items: [
        { kind: "character", fields: { name: "Batch character", role: "supporting", identity: "ferrymaster" } },
      ] }), finalBlock: true }
    }, reply,
  ], {})
  assert.equal(batch.incomplete, undefined)
  assert.equal(batch.steps[0].status, "partial")
  assert.deepEqual(batch.changes.map(change => change.title), ["Batch pier", "Batch character"])
  assert.deepEqual(batch.steps.map(step => step.targets.map(target => target.title)), [["Batch pier"], ["Batch character"]])
  const feasibleSubset = await agentRun("Make a place and link a world item to a missing parent", [
    tool("write", { items: [
      { kind: "world", fields: { title: "Broken parent", parentId: "unknown" } },
      { kind: "location", fields: { name: "Independent pier", kind: "building" } },
    ] }), reply,
  ])
  assert.equal(feasibleSubset.incomplete, 1)
  assert.equal(feasibleSubset.steps[0].status, "partial")
  assert.deepEqual(feasibleSubset.changes.map(change => change.title), ["Independent pier"])
  assert.equal((await apply(feasibleSubset, feasibleSubset.changes)).status, 200)
  const { data: firstCard } = await api("POST", "/world", { novelId, category: "rule", title: "First rule" })
  const { data: lastCard } = await api("POST", "/world", { novelId, category: "rule", title: "Last rule" })
  const { data: childCard } = await api("POST", "/world", { novelId, category: "rule", title: "Child rule", parentId: firstCard.id })
  const orderEndpoint = `/codex-order?novelId=${novelId}`
  assert.deepEqual((await api("GET", orderEndpoint)).data, {})
  const reorder = (id, anchor) => api("POST", "/codex-order", { novelId, group: "world", id, anchor, after: false })
  assert.equal((await reorder(lastCard.id, firstCard.id)).status, 200)
  const savedOrder = (await api("GET", orderEndpoint)).data.world
  assert(savedOrder.indexOf(lastCard.id) < savedOrder.indexOf(firstCard.id))
  assert.equal((await reorder(childCard.id, lastCard.id)).status, 400)
  assert.deepEqual((await api("GET", orderEndpoint)).data.world, savedOrder)
  assert.equal((await api("GET", `/world/${childCard.id}`)).data.parentId, firstCard.id)
  const discussion = await agentRun("你觉得怎么改合适？", [
    tool("read", { kind: "world", id: firstCard.id }),
    tool("write", { items: [{ kind: "world", id: firstCard.id, fields: { summary: "Unauthorized" } }], reason: "Edit the manuscript immediately" }),
    "确实有些重叠，可以让第三程造式、第五程借势。",
  ], {}, events => {
    const answer = events.findIndex(event => event.type === "agent" && event.run.answering)
    assert(answer >= 0)
    assert.equal(events[answer].run.status, "running")
    assert.match(events[answer].run.summary, /第三程造式/)
    assert.equal(events.findLast(event => event.type === "agent").run.answering, undefined)
  })
  assert.equal(discussion.steps[0].status, "complete")
  assert.equal(discussion.steps[1].status, "error")
  assert.equal(discussion.changes.length, 0)
  assert.match(discussion.summary, /第三程造式/)
  assert(!(discussion.progress ?? []).some(progress => progress.text === discussion.summary))
  const cardWithoutReply = await agentRun("Prepare a change to the first rule", [
    tool("read", { kind: "world", id: firstCard.id }),
    tool("write", { items: [{ kind: "world", id: firstCard.id, fields: { summary: "A useful rule." } }] }),
    "",
  ], {})
  assert.equal(cardWithoutReply.recap, true)
  assert.deepEqual(cardWithoutReply.changes[0].after, { summary: "A useful rule." })
  const asksForAdvice = await agentRun("你觉得这个规则有什么问题？怎么改比较自然？", [
    tool("reject_change", { changeId: cardWithoutReply.changes[0].id }),
    tool("write", { items: [{ kind: "world", id: cardWithoutReply.changes[0].id, fields: { summary: "Do not stage this." } }] }),
    "可以先说清这个规则的限制，再举一个例子。",
  ], { previousRunId: cardWithoutReply.id })
  assert.deepEqual(asksForAdvice.changes, [])
  assert(asksForAdvice.steps.every(step => step.status === "error"))
  assert.equal((await api("GET", `/ai/agent/${cardWithoutReply.id}?novelId=${novelId}`)).data.changes[0].state, "pending")
  const asksForEdit = await agentRun("你觉得怎么改合适？请帮我改这张设定卡。", [
    tool("read", { kind: "world", id: firstCard.id }),
    tool("write", { items: [{ kind: "world", id: firstCard.id, fields: { summary: "The rule takes effect at dawn." } }] }),
    reply,
  ], {})
  assert.equal(asksForEdit.changes[0].state, "pending")
  const concurrentChapter = (await api("POST", "/chapters", {
    novelId, title: "Concurrent save fixture", content: "<p>Original</p>",
  })).data
  const chapterRoute = `/chapters/${concurrentChapter.id}`
  const stamp = "2099-01-01T00:00:00.000Z"
  const fixtureDb = new DatabaseSync(dbPath)
  try {
    fixtureDb.prepare("UPDATE chapters SET updated_at = ? WHERE id = ?").run(stamp, concurrentChapter.id)
  } finally {
    fixtureDb.close()
  }
  const versionsRoute = `${chapterRoute}/versions`
  const savedVersion = await api("POST", versionsRoute, { expectedUpdatedAt: stamp })
  assert.equal(savedVersion.status, 201)
  assert.equal(savedVersion.data.source, "manual")
  const versionRoute = `${versionsRoute}/${savedVersion.data.id}`
  assert.equal((await api("GET", versionRoute)).data.content, concurrentChapter.content)
  assert.equal("content" in (await api("GET", versionsRoute)).data.items[0], false)
  const firstSave = await api("PATCH", chapterRoute, { expectedUpdatedAt: stamp, content: "<p>Newer draft</p>" })
  assert.equal(firstSave.status, 200)
  assert.equal(firstSave.data.updatedAt, "2099-01-01T00:00:00.001Z")
  const staleSave = await api("PATCH", chapterRoute, {
    expectedUpdatedAt: stamp, title: "Stale title", content: concurrentChapter.content,
  })
  assert.equal(staleSave.status, 409)
  assert.equal((await api("PATCH", chapterRoute, { expectedUpdatedAt: null, content: concurrentChapter.content })).status, 409)
  assert.deepEqual((await api("GET", chapterRoute)).data, firstSave.data)
  const nextSave = await api("PATCH", chapterRoute, { expectedUpdatedAt: firstSave.data.updatedAt, title: "Merged title" })
  assert.equal(nextSave.status, 200)
  assert.equal(nextSave.data.content, "<p>Newer draft</p>")
  assert.equal(nextSave.data.title, "Merged title")
  assert.equal((await api("POST", versionsRoute, { expectedUpdatedAt: stamp })).status, 409)
  assert.equal((await api("PATCH", versionRoute, { expectedUpdatedAt: stamp })).status, 409)
  assert.equal((await api("GET", versionsRoute)).data.items.length, 1)
  const restoredVersion = await api("PATCH", versionRoute, { expectedUpdatedAt: nextSave.data.updatedAt })
  assert.equal(restoredVersion.status, 200)
  assert.equal(restoredVersion.data.content, concurrentChapter.content)
  assert.equal(restoredVersion.data.title, nextSave.data.title)
  const [restorePoint] = (await api("GET", versionsRoute)).data.items
  assert.equal(restorePoint.source, "before_restore")
  const restorePointRoute = `${versionsRoute}/${restorePoint.id}`
  assert.equal((await api("GET", restorePointRoute)).data.content, nextSave.data.content)
  const sameVersion = await api("PATCH", versionRoute, { expectedUpdatedAt: restoredVersion.data.updatedAt })
  assert.equal(sameVersion.status, 200)
  assert.equal((await api("GET", versionsRoute)).data.items.length, 2)
  assert.equal((await api("DELETE", restorePointRoute)).status, 200)
  assert.equal((await api("GET", restorePointRoute)).status, 404)
  assert.equal((await api("DELETE", chapterRoute)).status, 200)
  assert.equal((await api("GET", versionRoute)).status, 404)

  const chapter = (await api("POST", "/chapters", { novelId, title: "Test chapter", content: "<p>Before</p><p>Chosen</p><p>After</p>" })).data
  const selectionRun = await agentRun("Only replace the selected text", [
    tool("read", { kind: "chapter", id: chapter.id }),
    tool("edit_prose", { id: chapter.id, mode: "selection", instruction: "Polish the selection" }),
    (messages) => {
      assert.match(messages[0].content[0].text, /Polishing requirements/)
      assert.match(messages.at(-1).content[0].text, /replacements/)
      return replaceSelection(1, "Revised $&")
    }, reply,
  ], { chapterId: chapter.id, selection: "Chosen", writingPreset: "polish", locale: "en", context: { includeSelection: true } })
  assert.equal(selectionRun.summary, "Done")
  assert.deepEqual(selectionRun.changes[0].after, { content: "<p>Before</p><p>Revised $&amp;</p><p>After</p>" })
  assert.equal((await apply(selectionRun, selectionRun.changes)).status, 200)
  const repeatedHtml = "<p>Same line.</p><p>Same <strong>line.</strong></p><p>Next line.</p><p>Untouched.</p>"
  const { data: repeated } = await api("POST", "/chapters", { novelId, title: "Selection range", content: repeatedHtml })
  const { data: quoteSession } = await api("POST", "/chat/sessions", { novelId, chapterId: repeated.id, agentId: "supervisor" })
  const quote = "Same line.\nNext line."
  const range = { chapterTitle: repeated.title, from: 11, to: 11 + quote.length, startLine: 2, endLine: 3 }
  const ranged = await agentRun("Polish the selected lines", [
    tool("read", { kind: "chapter", id: repeated.id }),
    tool("edit_prose", { id: repeated.id, mode: "selection", instruction: "Polish the selection" }),
    replaceSelection(2, "　Updated line.  "), reply,
  ], { chapterId: repeated.id, sessionId: quoteSession.id, selection: quote, selectionReference: range, context: { includeSelection: true } })
  assert.equal(ranged.changes[0].after.content, repeatedHtml.replace("Next line.", "Updated line."))
  const retriedParagraphs = await agentRun("Polish the selected lines again", [
    tool("read", { kind: "chapter", id: repeated.id }),
    tool("edit_prose", { id: repeated.id, mode: "selection", instruction: "Polish the selection" }),
    replaceSelection(1, "Same line.\n\nUpdated line."),
    (messages) => {
      assert.match(messages.at(-1).content[0].text, /只使用 selection 中的编号/)
      return replaceSelection(2, "Updated line.")
    }, reply,
  ], { chapterId: repeated.id, selection: quote, selectionReference: range, context: { includeSelection: true } })
  assert.equal(retriedParagraphs.changes[0].after.content, repeatedHtml.replace("Next line.", "Updated line."))
  const invalidTarget = await agentRun("Polish the selected lines", [
    tool("read", { kind: "chapter", id: repeated.id }),
    tool("edit_prose", { id: repeated.id, mode: "selection", instruction: "Polish the selection" }),
    replaceSelection(3, "Outside selection"), JSON.stringify({ replacements: [
      { id: 1, text: "One." }, { id: 1, text: "Two." },
    ] }), reply,
  ], { chapterId: repeated.id, selection: quote, selectionReference: range, context: { includeSelection: true } })
  assert.deepEqual(invalidTarget.changes, [])
  assert.equal((await api("GET", `/chapters/${repeated.id}`)).data.content, repeatedHtml)
  const quoteHistory = (await api("GET", `/chat/sessions/${quoteSession.id}/messages?novelId=${novelId}`)).data.items
  assert.deepEqual(quoteHistory.find(message => message.role === "user").actions[0].payload, { text: quote, reference: range })
  const duplicated = await agentRun("Change the second occurrence", [
    tool("read", { kind: "chapter", id: repeated.id }),
    tool("edit_prose", { id: repeated.id, mode: "selection", instruction: "Change the selected phrase" }),
    replaceSelection(1, "New line."), reply,
  ], { chapterId: repeated.id, selection: "Same line.", selectionReference: { ...range, to: 21, endLine: 2 }, context: { includeSelection: true } })
  assert.equal(duplicated.changes[0].after.content, repeatedHtml.replace("Same <strong>", "New <strong>"))
  const shortSelection = await agentRun("这里顺一点", [
    (messages) => {
      assert.equal(JSON.parse(messages.at(-1).content[0].text).current.selection, "Same line.")
      return tool("edit_prose", { id: repeated.id, mode: "selection", instruction: "Smooth it" })
    },
    (messages) => {
      const current = JSON.parse(messages.at(-2).content[0].text).current
      assert.match(current.after, /Next line/)
      return replaceSelection(1, "Better line.")
    }, reply,
  ], { chapterId: repeated.id, selection: "Same line.", selectionReference: { ...range, to: 21, endLine: 2 }, context: { includeSelection: true } })
  assert.equal(shortSelection.changes[0].targetId, repeated.id)
  assert.match(shortSelection.changes[0].after.content, /^<p>Same line\.<\/p>/)
  const appendShort = await agentRun("接着写", [
    tool("edit_prose", { id: repeated.id, mode: "append", instruction: "Continue" }),
    "Then she went home.", reply,
  ], { chapterId: repeated.id })
  assert.deepEqual(appendShort.changes[0].after, { content: repeatedHtml + "<p>Then she went home.</p>" })
  assert.equal(appendShort.changes[0].targetId, repeated.id)
  const firstBlank = (await api("POST", "/chapters", { novelId, title: "Draft One" })).data
  const secondBlank = (await api("POST", "/chapters", { novelId, title: "Draft Two" })).data
  const appendDraft = id => tool("edit_prose", { id, mode: "append", instruction: "Draft the chapter." })
  const drafted = await agentRun("Draft both empty chapters.", [
    appendDraft(firstBlank.id),
    "Draft One\nFirst scene.\n\nStill the first scene.",
    tool("read", { kind: "chapter", id: secondBlank.id }),
    appendDraft(secondBlank.id),
    "Second scene.",
    tool("edit_prose", { id: firstBlank.id, mode: "patch", instruction: "Revise again.", edits: [
      { original: "Missing line.", replacement: "Unrequested change." },
    ] }),
    messages => {
      assert.equal(JSON.parse(messages.at(-1).content[0].text).alreadyPrepared, true)
      return tool("edit_prose", { id: secondBlank.id, mode: "patch", instruction: "Revise again.", edits: [
        { original: "Missing line.", replacement: "Unrequested change." },
      ] })
    },
  ], { chapterId: firstBlank.id })
  assert.equal(drafted.incomplete, undefined)
  assert.equal(drafted.recap, true)
  assert.equal(drafted.changes.length, 2)
  await api("PATCH", `/chapters/${firstBlank.id}`, { orderIndex: 0 })
  await api("PATCH", `/chapters/${secondBlank.id}`, { content: "<p>Author edit.</p>" })
  assert.equal((await apply(drafted, [drafted.changes[0]])).status, 200)
  assert.equal((await apply(drafted, [drafted.changes[1]])).status, 409)
  assert.equal((await api("GET", `/chapters/${firstBlank.id}`)).data.content, "<p>First scene.</p><p>Still the first scene.</p>")
  assert.equal((await api("GET", `/chapters/${secondBlank.id}`)).data.content, "<p>Author edit.</p>")
  const paragraph = await agentRun("Add a separate paragraph after the first scene.", [
    tool("read", { kind: "chapter", id: firstBlank.id, offset: 7 }),
    tool("edit_prose", { id: firstBlank.id, mode: "patch", instruction: "Insert a paragraph.", edits: [
      { original: "First scene.", replacement: "Arrival.</p><p>Departure." },
    ] }),
    messages => {
      assert.match(JSON.parse(messages.findLast(message => message.role === "tool").content[0].text).error.message, /纯文本/)
      return tool("edit_prose", { id: firstBlank.id, mode: "patch", reason: "Add a separate paragraph", instruction: "Insert a paragraph.", edits: [
        { original: "First scene.", replacement: "Arrival.\nDeparture.", placement: "after" },
      ] })
    },
    reply,
  ], { chapterId: firstBlank.id })
  assert.match(paragraph.steps[0].detail, /前面还有未读内容/)
  assert.equal(paragraph.incomplete, undefined)
  assert.equal((await apply(paragraph, paragraph.changes)).status, 200)
  assert.equal((await api("GET", `/chapters/${firstBlank.id}`)).data.content,
    "<p>First scene.</p><p>Arrival.</p><p>Departure.</p><p>Still the first scene.</p>")
  await agentRun("Read only the opening of Draft One, then continue Draft Two.", [
    tool("read", { kind: "chapter", id: firstBlank.id, limit: 15 }),
    appendDraft(secondBlank.id),
    messages => {
      const materials = messages.filter(message => message.role === "user").map(message => JSON.parse(message.content[0].text))
        .find(message => message.referenceMaterials).referenceMaterials
      const source = materials.find(material => material.key === `chapter:${firstBlank.id}`).value
      assert.deepEqual(source.excerpts, [{ from: 0, to: 15, content: "<p>First scene." }])
      assert.equal(source.content, undefined)
      return "They left."
    },
    reply,
  ], { chapterId: secondBlank.id })
  await api("DELETE", `/chapters/${firstBlank.id}`)
  await api("DELETE", `/chapters/${secondBlank.id}`)
  const measuredAppend = await agentRun("Continue with at least six words", [
    tool("edit_prose", { id: repeated.id, mode: "append", instruction: "Continue", minimumWords: 6 }),
    "Short draft.",
    (messages) => {
      const feedback = JSON.parse(messages.at(-1).content[0].text)
      assert.deepEqual([feedback.actualWords, feedback.minimumWords], [2, 6])
      assert.equal(messages.at(-2).content[0].text, "Short draft.")
      return "She reached home before the storm."
    }, reply,
  ], { chapterId: repeated.id })
  assert.equal(measuredAppend.incomplete, undefined)
  assert.equal(measuredAppend.changes.length, 1)
  assert.equal(measuredAppend.changes[0].after.content, repeatedHtml + "<p>She reached home before the storm.</p>")
  const shortDraft = await agentRun("Continue with at least fifty words", [
    tool("edit_prose", { id: repeated.id, mode: "append", instruction: "Continue", minimumWords: 50 }),
    "Short draft.", "Still short.", reply,
  ], { chapterId: repeated.id })
  assert.equal(shortDraft.incomplete, 1)
  assert.equal(shortDraft.changes[0].after.content, repeatedHtml + "<p>Short draft.</p>")
  const cardImport = "【人物】\n周晚：渡口记账人。\n\n【地点】\n江尾渡：退潮时送信。\n\n这些是我整理的设定，按各自的类别帮我新建，不要漏项。"
  const importedCards = await agentRun(cardImport, [
    (messages, tools) => {
      const current = JSON.parse(messages.at(-1).content[0].text)
      assert.equal(current.current.request, cardImport)
      assert.equal(current.history[0].content, "不要动设定，只改第一章正文。")
      assert.equal(current.previousCandidates.length, 1)
      assert.deepEqual(tools.map(tool => tool.name), [
        "search", "read", "write", "edit_prose", "split_chapter", "move_chapter", "rename_chapter", "delete_chapter", "merge_chapters", "move_chapter_blocks", "organize_chapters", "delete",
      ])
      for (const tool of tools) {
        assert.equal(tool.parameters.type, "object", `${tool.name} must declare object parameters for OpenAI-compatible servers`)
        assert(tool.parameters.properties, `${tool.name} must declare top-level properties`)
      }
      const proseParameters = tools.find(tool => tool.name === "edit_prose").parameters
      assert.deepEqual(proseParameters.properties.mode.enum, ["patch", "selection", "append", "rewrite"])
      assert.deepEqual([...proseParameters.required].sort(), ["instruction", "mode", "reason"])
      assert.equal(proseParameters.oneOf.length, 4)
      assert.equal(tools.find(tool => tool.name === "search").parameters.properties.limit.maximum, 60)
      return tool("edit_prose", { id: repeated.id, mode: "rewrite", reason: current.history[0].content, instruction: "Continue the old task" })
    },
    tool("write", { items: [{ kind: "world", id: firstCard.id, fields: { summary: "Unauthorized update" } }] }),
    tool("write", { items: [{ kind: "blueprint", id: repeated.id, fields: { goal: "Unauthorized outline" } }] }),
    tool("write", { items: [{ kind: "character", fields: { name: "周晚", identity: "渡口记账人" } }] }),
    tool("write", { items: [{ kind: "location", fields: { name: "江尾渡", kind: "other", summary: "退潮时送信" } }] }),
    reply,
  ], {
    chapterId: repeated.id, previousRunId: appendShort.id, selection: "Same line.",
    history: [{ role: "user", content: "不要动设定，只改第一章正文。" }],
  })
  assert.deepEqual(importedCards.changes.map(change => [change.kind, change.targetId]),
    [["character", null], ["location", null]])
  assert(importedCards.steps.slice(0, 3).every(step => step.status === "error"))
  assert.equal((await api("GET", `/chapters/${repeated.id}`)).data.content, repeatedHtml)
  assert.equal((await api("GET", `/ai/agent/${appendShort.id}?novelId=${novelId}`)).data.changes[0].state, "pending")

  const malformed = await agentRun("Create a card for Recovery", [
    { name: "write", input: '{ "items": [' },
    messages => {
      const result = messages.findLast(message => message.role === "tool")
      assert.equal(result.isError, true)
      assert.equal(JSON.parse(result.content[0].text).error.code, "INVALID_JSON")
      return tool("write", { items: [{ kind: "character", fields: { name: "Recovery" } }] })
    }, reply,
  ])
  assert.equal(malformed.incomplete, undefined)
  assert.equal(malformed.changes[0].title, "Recovery")
  const questionAboutDraft = await agentRun("这里不是镇吗？", [
    tool("edit_prose", { id: appendShort.changes[0].id, mode: "patch", instruction: "Edit the draft" }),
    "如果设定是镇，这两处称呼要统一。",
  ], { chapterId: repeated.id, previousRunId: appendShort.id })
  assert.deepEqual(questionAboutDraft.changes, [])
  assert.equal((await api("GET", `/ai/agent/${appendShort.id}?novelId=${novelId}`)).data.changes[0].state, "pending")
  const correction = await agentRun("把上轮正文候选里的地名改成镇。", [
    tool("edit_prose", { id: chapter.id, mode: "rewrite", instruction: "Correct it" }),
    tool("read", { kind: "chapter", id: appendShort.changes[0].id }),
    tool("edit_prose", { id: appendShort.changes[0].id, mode: "patch", instruction: "Correct it", edits: [
      { original: "Untouched.", replacement: "The town was quiet." },
    ] }), reply,
  ], { chapterId: repeated.id, previousRunId: appendShort.id })
  assert.deepEqual(correction.changes[0].after, { content: repeatedHtml.replace("Untouched.", "The town was quiet.") + "<p>Then she went home.</p>" })
  assert.equal(correction.steps[0].status, "error")

  const localChapter = (await api("POST", "/chapters", {
    novelId, title: "Local edit", content: "<p>She lives in the village.</p><p><strong>Leave this alone.</strong></p>",
  })).data
  const localRun = await agentRun("Change this sentence to say she lives in town.", [
    tool("read", { kind: "chapter", id: localChapter.id }),
    tool("edit_prose", { id: localChapter.id, instruction: "Rewrite the chapter" }),
    tool("edit_prose", {
      id: localChapter.id, mode: "patch", instruction: "Correct the place",
      edits: [{ original: "in the village", replacement: "in town" }],
    }),
    reply,
  ], { chapterId: localChapter.id })
  assert(localRun.steps.some(step => step.tool === "edit_prose" && step.status === "error"))
  assert.deepEqual(localRun.changes.map(change => change.after), [
    { content: "<p>She lives in town.</p><p><strong>Leave this alone.</strong></p>" },
  ])
  const patchTool = (original, replacement) => tool("edit_prose", {
    id: localChapter.id, mode: "patch", instruction: "Correct one passage", edits: [{ original, replacement }],
  })
  const readLocalChapter = tool("read", { kind: "chapter", id: localChapter.id })
  const cappedPatch = await agentRun("Correct the place before reviewing the rest", [
    readLocalChapter,
    patchTool("in the village", "in town"),
    ...Array.from({ length: 18 }, () => readLocalChapter),
  ], { chapterId: localChapter.id })
  assert.equal(cappedPatch.summary, "本轮已达到处理步数上限。")
  assert.equal(cappedPatch.status, "ready")
  assert.deepEqual(cappedPatch.changes.map(change => [change.state, change.after]), [["pending", localRun.changes[0].after]])
  assert.equal((await api("GET", `/chapters/${localChapter.id}`)).data.content, localChapter.content)
  const recoveredPatch = await agentRun("Correct the place", [
    tool("read", {kind:"chapter", id:localChapter.id}),
    patchTool("Unmatched", "town"),
    patchTool("in the village", "in town"),
    patchTool("Unmatched", "town"),
    reply,
  ], {chapterId:localChapter.id})
  assert.equal(recoveredPatch.incomplete, 1)
  assert.deepEqual(recoveredPatch.steps.filter(step => step.tool === "edit_prose").map(step => step.status), ["error","complete","error"])
  const stoppedPatch = await agentRun("Correct the place", [
    tool("read", {kind:"chapter", id:localChapter.id}),
    patchTool("in the village", "in town"),
    patchTool("Unmatched", "town"),
    patchTool("Unmatched", "town"), reply,
  ], {chapterId:localChapter.id})
  assert.equal(stoppedPatch.incomplete, 1)
  assert.equal(stoppedPatch.changes[0].state, "pending")
  const { data: session } = await api("POST", "/chat/sessions", { novelId, chapterId: chapter.id, agentId: "supervisor" })
  const sessionPrompt = "Polish the selected text"
  const historyRoute = `/chat/sessions/${session.id}/messages?novelId=${novelId}`
  const selectionReplies = [
    tool("read", { kind: "chapter", id: chapter.id }),
    tool("edit_prose", { id: chapter.id, mode: "selection", instruction: "Polish" }),
  ]
  const firstAttempt = await agentRun(sessionPrompt, [...selectionReplies, replaceSelection(1, "Improved"), reply], {
    sessionId: session.id, chapterId: chapter.id, selection: "Revised $&", context: { includeSelection: true },
  })
  const history = (await api("GET", historyRoute)).data.items
  const savedAction = history.find(message => message.role === "assistant").actions[0]
  assert.equal(savedAction.payload.requestContext.selection, "Revised $&")
  assert.equal(savedAction.payload.requestContext.chapterId, chapter.id)
  const attemptedAgain = await agentRun(sessionPrompt, [...selectionReplies, replaceSelection(1, "Polished"), reply], {
    sessionId: session.id, chapterId: localChapter.id, retryRunId: firstAttempt.id,
    context: { includeSelection: false },
  })
  assert.equal(attemptedAgain.chapterId, chapter.id)
  assert.equal(attemptedAgain.messageId, firstAttempt.messageId)
  assert.equal(attemptedAgain.changes[0].targetId, chapter.id)
  assert.deepEqual(attemptedAgain.changes[0].after, { content: "<p>Before</p><p>Polished</p><p>After</p>" })
  assert.equal((await api("GET", historyRoute)).data.items.length, 2)
  assert.equal((await apply(firstAttempt, firstAttempt.changes)).status, 409)
  const revisionChapter = (await api("POST", "/chapters", {
    novelId, title: "Revision base", content: "<p>Doors open.</p><p><strong>Light on.</strong></p>",
  })).data
  const revisionSession = (await api("POST", "/chat/sessions", { novelId, agentId: "supervisor" })).data
  const revisionContext = { sessionId: revisionSession.id, chapterId: revisionChapter.id }
  const revisionHistory = `/chat/sessions/${revisionSession.id}/messages?novelId=${novelId}`
  const proseChange = (id, original, replacement) => tool("edit_prose", {
    mode: "patch", id, instruction: "Revise the passage", edits: [{ original, replacement }],
  })
  const parent = await agentRun("Close the doors.", [
    tool("read", { kind: "chapter", id: revisionChapter.id }),
    proseChange(revisionChapter.id, "Doors open.", "Doors closed."), reply,
  ], revisionContext)
  const parentId = parent.changes[0].id
  const revisePrompt = "Continue revising this proposal: Turn off the light."
  const reviseContext = { ...revisionContext, previousRunId: parent.id, continuesCandidate: true }
  const readParent = tool("read", { kind: "chapter", id: parentId })
  const child = await agentRun(revisePrompt, [readParent, proseChange(parentId, "Light on.", "Lights out."), reply], reviseContext)
  const retryChild = { ...revisionContext, retryRunId: child.id }
  const stoppedRetry = await agentRun(revisePrompt, [readParent, proseChange(parentId, "Light on.", "Dim light."),
    { thoughts: ["Stop here"], finish: "aborted" }], retryChild)
  assert.equal(stoppedRetry.status, "aborted")
  assert.deepEqual(stoppedRetry.changes, [])
  const failedRetry = await agentRun(revisePrompt, [readParent, proseChange(parentId, "Missing text.", "Dim light."), reply], retryChild)
  assert.equal(failedRetry.incomplete, 1)
  assert.equal((await api("GET", revisionHistory)).data.items.at(-1).actions[0].id, child.id)
  assert.equal((await api("GET", `/ai/agent/${child.id}?novelId=${novelId}`)).data.changes[0].state, "pending")
  const childReplacement = await agentRun(revisePrompt, [
    readParent, proseChange(parentId, "Light on.", "Dim light."),
    messages => `Ready (${JSON.parse(messages.at(-1).content[0].text).changeId}, pending).`,
  ], retryChild)
  assert.equal(childReplacement.changes[0].after.content, "<p>Doors closed.</p><p><strong>Dim light.</strong></p>")
  assert.doesNotMatch(childReplacement.summary, /change_[a-f0-9]+/)
  assert.equal((await apply(child, child.changes)).status, 409)
  assert.equal((await apply(childReplacement, childReplacement.changes)).status, 200)
  const noOp = await agentRun("Keep the doors closed.", [
    tool("read", { kind: "chapter", id: revisionChapter.id }),
    proseChange(revisionChapter.id, "Doors closed.", "Doors closed."), reply,
  ], revisionContext)
  assert.deepEqual(noOp.changes, [])
  assert.equal(noOp.incomplete, undefined)
  assert.equal(noOp.steps.at(-1).status, "complete")

  const outlineOnly = await agentRun("Draft using only the outlines.", [
    tool("read", { kind: "chapter", id: revisionChapter.id, field: "content" }),
    messages => {
      const context = JSON.parse(messages[1].content[0].text)
      assert.deepEqual(context.history, [])
      assert.deepEqual(context.current.mentions, [])
      const receipt = JSON.parse(messages.at(-1).content[0].text)
      assert.equal(receipt.empty, false)
      assert.equal(receipt.manuscriptOmitted, true)
      assert.equal(receipt.content, undefined)
      return appendDraft(revisionChapter.id)
    },
    messages => {
      assert(!JSON.stringify(messages).includes("Doors closed."))
      assert(!JSON.stringify(messages).includes("Dim light."))
      return "Rain began."
    }, reply,
  ], { ...revisionContext, chapterId: localChapter.id, context: { outlineOnly: true, includeSelection: true },
    selection: "Doors closed.", history: [{ role: "assistant", content: "Dim light." }],
    mentions: [{ type: "chapter", id: revisionChapter.id, label: "Revision base" }] })
  assert.equal(outlineOnly.changes[0].after.content, "<p>Doors closed.</p><p><strong>Dim light.</strong></p><p>Rain began.</p>")
  assert.equal(outlineOnly.steps[0].manuscriptChars, undefined)
  assert.equal(outlineOnly.steps[1].usedManuscriptTail, undefined)
  assert.equal((await apply(outlineOnly, outlineOnly.changes)).status, 200)
  const insertBook = (await api("POST", "/novels", { title: "Insertion fixture" })).data
  const insertVolume = (await api("POST", "/volumes", { novelId: insertBook.id, title: "Volume one" })).data
  const [leftNeighbor, rightNeighbor, lastChapter] = await Promise.all([
    ["第一章 开场", "<p>First scene.</p>"],
    ["第二章 旧稿", "<p>Old opening.</p>"],
    ["第三章 尾声", "<p>Last scene.</p>"],
  ].map(async ([title, content], orderIndex) => (await api("POST", "/chapters", {
    novelId: insertBook.id, volumeId: insertVolume.id, title, content, orderIndex,
  })).data))
  const insertContext = { novelId: insertBook.id, chapterId: leftNeighbor.id }
  const insertPrompt = "在第二章之前再写点，然后修改旧稿开头。"
  const editNeighbor = [tool("read", { kind: "chapter", id: rightNeighbor.id }),
    proseChange(rightNeighbor.id, "Old opening.", "New opening.")]
  const inserted = await agentRun(insertPrompt, [
    ...editNeighbor,
    tool("edit_prose", { mode: "rewrite", title: "第二章 插曲", instruction: "Draft the interlude." }),
    "第二章 插曲\nThe river turned.", reply,
  ], insertContext)
  const insertion = inserted.changes.find(change => change.chapterInsertion)
  assert.deepEqual(insertion.chapterInsertion, { anchorId: rightNeighbor.id, anchorTitle: rightNeighbor.title, volumeId: insertVolume.id, placement: "before" })
  assert.equal(insertion.title, "插曲")
  const applyInsertion = (value, selections) => api("POST", `/ai/agent/${value.id}/apply`,
    { novelId: insertBook.id, selections: selections.map(({ id }) => ({ id })) })
  const order = async () => (await api("GET", `/novels/${insertBook.id}/tree`)).data.volumes[0].chapters.map(c => [c.title, c.content])
  const initialOrder = [leftNeighbor, rightNeighbor, lastChapter].map(c => [c.title, c.content])
  assert.deepEqual(await order(), initialOrder)
  await api("PATCH", `/chapters/${rightNeighbor.id}`, { title: "Renamed anchor" })
  assert.equal((await applyInsertion(inserted, inserted.changes)).status, 409)
  assert.equal((await order())[1][1], rightNeighbor.content)
  await api("PATCH", `/chapters/${rightNeighbor.id}`, { title: rightNeighbor.title })
  assert.equal((await applyInsertion(inserted, inserted.changes)).status, 200)
  assert.deepEqual(await order(), [initialOrder[0], ["插曲", "<p>The river turned.</p>"],
    [rightNeighbor.title, "<p>New opening.</p>"], initialOrder[2]])
  assert.equal((await api("POST", `/ai/agent/${inserted.id}/apply`, { novelId: insertBook.id, op: "undo" })).status, 200)
  assert.deepEqual(await order(), initialOrder)
  const unplaced = await agentRun("插入一章新正文。", [
    tool("edit_prose", { mode: "rewrite", title: "Unplaced", instruction: "Draft a chapter." }), reply,
  ], insertContext)
  assert.equal(unplaced.incomplete, 1)
  assert.equal(unplaced.changes.length, 0)
  const explicit = await agentRun("Insert an interlude.", [
    tool("edit_prose", { mode: "rewrite", title: "Interlude", instruction: "Draft an interlude.",
      insert: { anchorId: leftNeighbor.id, placement: "after" } }),
    "A bell rang.", reply,
  ], insertContext)
  assert.equal((await applyInsertion(explicit, explicit.changes)).status, 200)
  assert.deepEqual((await order()).map(([title]) => title), [leftNeighbor.title, "Interlude", rightNeighbor.title, lastChapter.title])
  const movedVolume = (await api("POST", "/volumes", { novelId: insertBook.id, title: "第八卷 前记" })).data
  const prelude = (await api("POST", "/chapters", {
    novelId: insertBook.id, volumeId: movedVolume.id, title: "前记", content: "<p>Prologue.</p>",
  })).data
  assert.equal((await api("PATCH", `/volumes/${movedVolume.id}`, { orderIndex: 0 })).status, 200)

  const byNumber = await agentRun("按新目录修改第二卷的全书第四章的第一句话。", [
    tool("search", { kind: "chapter", query: "第三章" }),
    (messages) => {
      const { items } = chapterReceipt(messages)
      assert.equal(items.length, 1)
      assert.equal(items[0].title, "Interlude")
      assert.equal(items[0].chapterNumber, 3)
      assert.equal(items[0].volumeNumber, 2)
      return tool("search", { kind: "chapter", query: "第 1 卷 · 第 4 章" })
    },
    (messages) => {
      assert.equal(chapterReceipt(messages).total, 0)
      return tool("search", { kind: "chapter", query: "Volume 2, Chapter 4" })
    },
    (messages) => {
      const result = chapterReceipt(messages)
      assert.equal(result.ambiguousNumber, true)
      assert.deepEqual(result.items.map(item => item.id), [rightNeighbor.id, lastChapter.id])
      return tool("search", { kind: "chapter", query: "Volume 2, global Chapter 4" })
    },
    (messages) => {
      const { items } = chapterReceipt(messages)
      assert.equal(items.length, 1)
      assert.equal(items[0].id, rightNeighbor.id)
      assert.equal(items[0].chapterNumber, 4)
      assert.equal(items[0].volumeNumber, 2)
      return tool("read", { kind: "chapter", id: items[0].id })
    },
    (messages) => {
      const source = chapterReceipt(messages)
      assert.equal(source.id, rightNeighbor.id)
      assert.equal(source.content, rightNeighbor.content)
      return proseChange(source.id, "Old opening.", "Revised by number.")
    },
    reply,
  ], { novelId: insertBook.id, chapterId: prelude.id })
  assert.equal(byNumber.changes[0].targetId, rightNeighbor.id)
  assert.equal((await applyInsertion(byNumber, byNumber.changes)).status, 200)
  assert.equal((await api("GET", `/chapters/${rightNeighbor.id}`)).data.content, "<p>Revised by number.</p>")
  assert.equal((await api("GET", `/chapters/${lastChapter.id}`)).data.content, lastChapter.content)
  for (let orderIndex = 1; orderIndex < 6; orderIndex++) {
    await api("POST", "/chapters", { novelId: insertBook.id, volumeId: movedVolume.id, title: "前卷", orderIndex })
  }
  const localNumber = await agentRun("修改第 2 卷里的第 1 章的开头。", [
    tool("search", { kind: "chapter", query: "第 2 卷里的第 1 章" }),
    (messages) => {
      const { items } = chapterReceipt(messages)
      assert.deepEqual(items.map(({ id, chapterNumber, chapterInVolume }) => [id, chapterNumber, chapterInVolume]),
        [[leftNeighbor.id, 7, 1]])
      return tool("read", { kind: "chapter", id: prelude.id })
    },
    proseChange(prelude.id, "Prologue.", "Wrong chapter."),
    (messages) => {
      assert.equal(chapterReceipt(messages).ok, false)
      return tool("search", { kind: "chapter", query: "Chapter 1 in Volume 2" })
    },
    (messages) => {
      assert.equal(chapterReceipt(messages).items[0].id, leftNeighbor.id)
      return tool("search", { kind: "chapter", query: "０７" })
    },
    (messages) => {
      assert.deepEqual(chapterReceipt(messages).items.map(({ id, chapterNumber }) => [id, chapterNumber]), [[leftNeighbor.id, 7]])
      return tool("read", { kind: "chapter", id: leftNeighbor.id })
    },
    proseChange(leftNeighbor.id, "First scene.", "Correct chapter seven."),
    reply,
  ], { novelId: insertBook.id, chapterId: prelude.id })
  assert.deepEqual(localNumber.changes.map(({ targetId }) => targetId), [leftNeighbor.id])
  assert.equal((await applyInsertion(localNumber, localNumber.changes)).status, 200)
  assert.equal((await api("GET", `/chapters/${leftNeighbor.id}`)).data.content, "<p>Correct chapter seven.</p>")
  assert.equal((await api("GET", `/chapters/${prelude.id}`)).data.content, prelude.content)
  await api("DELETE", `/novels/${insertBook.id}`)
  const replyCard = (await api("POST", "/characters", { novelId, name: "Fen at the ferry" })).data
  const namedSources = await agentRun("Find the chapter and character card.", [
    tool("read", { kind: "chapter", id: revisionChapter.id }),
    tool("read", { kind: "character", id: replyCard.id }),
    `The chapter is \`${revisionChapter.id}\`. See [the character card](${replyCard.id}). (agent_1234567890abcdef1234)`,
  ], revisionContext)
  assert.equal(namedSources.summary.trim(), "The chapter is Revision base. See the character card.")
  assert.deepEqual(namedSources.replySources.map(({ kind, id }) => [kind, id]), [
    ["chapter", revisionChapter.id], ["character", replyCard.id],
  ])
  await api("DELETE", `/characters/${replyCard.id}`)
  const { data: separateSession } = await api("POST", "/chat/sessions", { novelId, agentId: "supervisor" })
  const foreignRun = await call("POST", "/clio/api/ai/agent", JSON.stringify({
    novelId, sessionId: separateSession.id, chapterId: chapter.id, previousRunId: firstAttempt.id,
    message: "Continue a candidate from another conversation",
  }))
  assert(foreignRun.body.includes("任务不属于该会话"))
  assert.deepEqual((await api("GET", `/chat/sessions/${separateSession.id}/messages?novelId=${novelId}`)).data.items, [])
  const { data: qaVolume } = await api("POST", "/volumes", { novelId, title: "First volume" })
  const { data: archiveChapter } = await api("POST", "/chapters", { novelId, volumeId: qaVolume.id, title: "Archived chapter", content: "<p>The lamp went out.</p>" })
  const { data: laterChapter } = await api("POST", "/chapters", { novelId, volumeId: qaVolume.id, title: "Later chapter", content: "<p>Before dawn.</p>" })
  const treeResult = await api("GET", `/novels/${novelId}/tree`)
  assert(treeResult.data.volumes.find(volume => volume.id === qaVolume.id).chapters.some(item => item.id === archiveChapter.id))
  const { data: archive } = await api("POST", "/archives", {
    novelId, chapterId: archiveChapter.id, chapterSummary: "The lamp went out.", generatedBy: "manual",
  })
  assert.equal((await api("GET", `/archives?novelId=${novelId}&chapterId=${archiveChapter.id}`)).data.item.id, archive.id)
  const archiveRead = await agentRun("Review the earlier archive", [
    tool("read", { kind: "archive", id: archiveChapter.id }), reply,
  ], { chapterId: laterChapter.id, context: { includeArchives: true } })
  assert.equal(archiveRead.steps[0].status, "complete")
  const futureRead = await agentRun("Review archives", [
    tool("read", { kind: "archive", id: archiveChapter.id }), reply,
  ], { chapterId: archiveChapter.id, context: { includeArchives: true } })
  assert.equal(futureRead.steps[0].status, "error")
  const readArchive = (id) => tool("read", { kind: "archive", id })
  const archiveLookup = await agentRun("Check archive availability", [
    readArchive(qaVolume.id),
    (messages) => {
      const receipt = chapterReceipt(messages)
      assert.equal(receipt.retryable, false)
      assert.match(receipt.error.message, /从章节目录选择/)
      return readArchive(qaVolume.id)
    },
    (messages) => {
      assert.equal(chapterReceipt(messages).reused, true)
      return tool("search", { kind: "chapter", query: laterChapter.title })
    },
    (messages) => {
      assert.equal(chapterReceipt(messages).items[0].archiveStatus, "missing")
      return readArchive(laterChapter.id)
    },
    (messages) => {
      const receipt = chapterReceipt(messages)
      assert.equal(receipt.chapterId, laterChapter.id)
      assert.equal(receipt.missing, true)
      return reply
    },
  ], { chapterId: localChapter.id, context: { includeArchives: true } })
  assert.equal(archiveLookup.status, "complete")
  assert.deepEqual(archiveLookup.steps.map(step => step.status), ["error", "error", "complete", "complete"])
  assert.equal(archiveLookup.steps[3].detail, "该章尚无故事档案")

  const worldText = '海风吹过，"等潮退再走"。'.repeat(330)
  const { data: longWorld } = await api("POST", "/world", { novelId, title: "Tide ledger", category: "rule", summary: "", content: worldText })
  await api("POST", "/world", { novelId, title: "Harbor bell", category: "rule", summary: "A cue in the Salt Crossing sequence." })
  let worldPage
  await agentRun("Verify the tide ledger", [
    tool("search", { kind: "world", query: "Salt Crossing" }),
    (messages) => {
      assert.equal(chapterReceipt(messages).total, 0)
      return tool("search", { kind: "world", query: "Salt Crossing", match: "title-or-summary" })
    },
    (messages) => {
      const receipt = chapterReceipt(messages)
      assert.equal(receipt.match, "title-or-summary")
      assert.equal(receipt.items[0].title, "Harbor bell")
      assert.equal(receipt.items[0].matchedBy, "summary")
      return tool("search", { query: longWorld.title })
    },
    (messages) => {
      const receipt = chapterReceipt(messages)
      assert.equal(receipt.error.code, "SEARCH_KIND_REQUIRED")
      return tool("search", { kind: "world", query: longWorld.title })
    },
    (messages) => {
      const item = chapterReceipt(messages).items[0]
      assert.equal(item.summaryPreview, "")
      assert.equal(item.content, undefined)
      return tool("read", { kind: "world", id: longWorld.id })
    },
    (messages) => {
      worldPage = chapterReceipt(messages)
      assert.equal(worldPage.field, "content")
      assert.equal(worldPage.source, "saved")
      assert.equal(worldPage.contentEnd, worldPage.content.length)
      assert(worldPage.nextOffset > 0)
      return tool("read", { kind: "world", id: longWorld.id, offset: worldPage.nextOffset })
    },
    (messages) => {
      const lastPage = chapterReceipt(messages)
      assert.equal(lastPage.nextOffset, null)
      assert.equal(worldPage.content + lastPage.content, worldText)
      return reply
    },
  ], { context: { includeWorld: true } })
  await api("PATCH", `/chapters/${localChapter.id}`, { content: "<p>Author edit after review opened.</p>" })
  assert.equal((await apply(localRun, localRun.changes)).status, 409)
  assert.equal((await api("GET", `/chapters/${localChapter.id}`)).data.content, "<p>Author edit after review opened.</p>")
  await api("PATCH", `/chapters/${localChapter.id}`, { content: localChapter.content })

  const manuscript = `<p>${'She said "wait". '.repeat(290)}The bridge closed.</p>`
  const longChapter = (await api("POST", "/chapters", { novelId, title: "Long chapter", content: manuscript })).data
  const readChapter = (offset) => tool("read", { kind: "chapter", id: longChapter.id, offset })
  function chapterReceipt(messages) {
    const receipt = messages.findLast(message => message.role === "tool").content[0].text
    assert(receipt.length <= 4000)
    return JSON.parse(receipt)
  }
  let firstPage
  const blueprintRun = await agentRun("根据正文改章纲", [
    { ...tool("read", { kind: "blueprint", id: longChapter.id }), thoughts: ["Read the ", "saved blueprint."], reply: "I will check the saved blueprint." },
    { ...readChapter(0), thoughts: ["Read the manuscript next."] },
    (messages) => {
      firstPage = chapterReceipt(messages)
      assert(firstPage.nextOffset > 0)
      assert.equal(firstPage.contentTotal, manuscript.length)
      return tool("write", { items: [{ kind: "blueprint", id: longChapter.id, sourceChapterId: longChapter.id, fields: { goal: "Premature" } }] })
    },
    (messages) => {
      assert.match(messages.findLast(message => message.role === "tool").content[0].text, /读完当前章正文/)
      return readChapter(firstPage.nextOffset)
    },
    (messages) => {
      const secondPage = chapterReceipt(messages)
      assert.equal(secondPage.contentOffset, firstPage.nextOffset)
      assert.equal(secondPage.nextOffset, null)
      assert.equal(firstPage.content + secondPage.content, manuscript)
      return tool("write", { items: [{ kind: "blueprint", id: longChapter.id, sourceChapterId: longChapter.id, fields: { goal: "The bridge closes.", suspense: "high", twist: "low" } }] })
    },
    reply,
  ], { chapterId: longChapter.id, context: { includeChapterBlueprint: true } }, events => {
    const thoughts = events.filter(event => event.type === "agent-thinking")
    assert.deepEqual(thoughts.slice(0, 7).map(event => [event.phase, event.thought.stepIndex, event.thought.text]), [
      ["start", 0, ""], ["delta", 0, "Read the "], ["delta", 0, "saved blueprint."], ["end", 0, "Read the saved blueprint."],
      ["start", 1, ""], ["delta", 1, "Read the manuscript next."], ["end", 1, "Read the manuscript next."],
    ])
  })
  assert.equal(blueprintRun.changes.length, 1)
  assert.equal(blueprintRun.changes[0].kind, "blueprint")
  assert.equal(blueprintRun.changes[0].targetId, longChapter.id)
  assert.deepEqual(blueprintRun.changes[0].after, { goal: "The bridge closes.", suspense: "high", twist: "low" })
  assert.equal(blueprintRun.progress[0].text, "I will check the saved blueprint.")
  assert.deepEqual((await api("GET", `/ai/agent/${blueprintRun.id}?novelId=${novelId}`)).data.thoughts.map(thought => thought.text), [
    "Read the saved blueprint.", "Read the manuscript next.",
  ])
  const chapterBlueprints = async () => (await api("GET", `/blueprints?novelId=${novelId}`)).data
  assert((await chapterBlueprints()).pendingChapterIds.includes(longChapter.id))
  assert.equal((await api("GET", `/chapters/${longChapter.id}/blueprint`)).data.goal, "")
  assert.equal((await apply(blueprintRun, blueprintRun.changes)).status, 200)
  const savedBlueprints = await chapterBlueprints()
  assert(!savedBlueprints.pendingChapterIds.includes(longChapter.id))
  const savedBlueprint = savedBlueprints.items.find(item => item.chapterId === longChapter.id)
  assert.deepEqual([savedBlueprint.suspense, savedBlueprint.twist], ["high", "low"])
  assert.equal((await api("GET", `/chapters/${longChapter.id}/blueprint`)).data.goal, "The bridge closes.")
  assert.equal((await api("GET", `/chapters/${longChapter.id}`)).data.content, manuscript)
  const revisedBlueprint = await agentRun("Refine the existing chapter blueprint", [
    tool("read", { kind: "blueprint", id: longChapter.id }),
    tool("write", { items: [{ kind: "blueprint", id: longChapter.id, fields: { goal: "Leave before the bridge closes.", suspense: "low", twist: "high" } }] }),
    reply,
  ], { chapterId: longChapter.id, context: { includeChapterBlueprint: true } })
  assert.equal(revisedBlueprint.changes[0].before.goal, "The bridge closes.")
  assert.equal((await api("GET", `/chapters/${longChapter.id}/blueprint`)).data.goal, "The bridge closes.")
  assert.equal((await apply(revisedBlueprint, revisedBlueprint.changes)).status, 200)
  assert.equal((await api("GET", `/chapters/${longChapter.id}/blueprint`)).data.goal, "Leave before the bridge closes.")
  assert.equal((await api("POST", `/ai/agent/${revisedBlueprint.id}/apply`, { novelId, op: "undo" })).status, 200)
  const restoredBlueprint = (await chapterBlueprints()).items.find(item => item.chapterId === longChapter.id)
  assert.deepEqual([restoredBlueprint.goal, restoredBlueprint.suspense, restoredBlueprint.twist], ["The bridge closes.", "high", "low"])
  const outlineDraft = await agentRun("Set a new goal", [
    tool("read", { kind: "blueprint", id: longChapter.id }),
    tool("write", { items: [{ kind: "blueprint", id: longChapter.id, fields: { goal: "Wait by the bridge." } }] }),
    reply,
  ], { chapterId: longChapter.id })
  assert((await chapterBlueprints()).pendingChapterIds.includes(longChapter.id))
  const alternateOutline = await agentRun("Propose a higher twist level", [
    tool("read", { kind: "blueprint", id: longChapter.id }),
    tool("write", { items: [{ kind: "blueprint", id: longChapter.id, fields: { twist: "high" } }] }),
    reply,
  ], { chapterId: longChapter.id })
  assert.equal((await chapterBlueprints()).pendingChapterIds.filter(id => id === longChapter.id).length, 1)
  assert.equal((await api("PATCH", `/ai/agent/${alternateOutline.id}`, {
    novelId, op: "reject", changeId: alternateOutline.changes[0].id,
  })).status, 200)
  assert((await chapterBlueprints()).pendingChapterIds.includes(longChapter.id))
  const invalidFollowUp = await agentRun("Revise the candidate", [
    tool("write", { items: [{ kind: "blueprint", id: outlineDraft.changes[0].id, fields: { unknownField: "invalid" } }] }),
    reply,
  ], { chapterId: longChapter.id, previousRunId: outlineDraft.id })
  assert.deepEqual(invalidFollowUp.changes, [])
  assert.equal((await api("GET", `/ai/agent/${outlineDraft.id}?novelId=${novelId}`)).data.changes[0].state, "pending")
  const retiredWhileGenerating = await agentRun("Continue revising the goal", [
    tool("read", { kind: "blueprint", id: outlineDraft.changes[0].id }),
    async () => {
      const rejected = await api("PATCH", `/ai/agent/${outlineDraft.id}`, {
        novelId, op: "reject", changeId: outlineDraft.changes[0].id,
      })
      assert.equal(rejected.status, 200)
      return tool("write", { items: [{ kind: "blueprint", id: outlineDraft.changes[0].id, fields: { goal: "Wait until dawn." } }] })
    }, reply,
  ], { chapterId: longChapter.id, previousRunId: outlineDraft.id })
  assert.deepEqual(retiredWhileGenerating.changes, [])
  assert.match(retiredWhileGenerating.steps[1].issues[0].message, /原候选已有更新/)
  assert.equal((await api("GET", `/ai/agent/${outlineDraft.id}?novelId=${novelId}`)).data.changes[0].state, "rejected")
  assert(!(await chapterBlueprints()).pendingChapterIds.includes(longChapter.id))
  assert.equal((await chapterBlueprints()).items.find(item => item.chapterId === longChapter.id).goal, "The bridge closes.")

  const character = (await api("POST", "/characters", { novelId, name: "Gu", identity: "teacher" })).data
  const snapshotRun = await agentRun("Only edit the speaking style", [
    tool("read", { kind: "character", id: character.id }),
    tool("write", { items: [{ kind: "character", id: character.id, fields: { speechStyle: "Plain" } }] }), reply,
  ], { snapshot: { kind: "character", id: character.id, fields: { identity: "unsaved draft" } } })
  assert.deepEqual(snapshotRun.changes[0].after, { speechStyle: "Plain" })
  assert.equal((await apply(snapshotRun, snapshotRun.changes)).status, 200)
  assert.equal((await api("GET", `/characters/${character.id}`)).data.identity, "teacher")

  async function draft(title) {
    const quote = "Gu wears a black coat."
    return agentRun("Draft a chapter and update the character card from it", [
      tool("edit_prose", { title, mode: "rewrite", instruction: "Continue", organizeNotes: true }),
      `${quote}\nA child asked a question.`,
      (messages) => {
        const [{ id: sourceId }] = JSON.parse(messages.at(-1).content[0].text).sources
        return JSON.stringify({ cards: [{
          kind: "character", fields: { name: "Gu", appearance: "Black coat", personality: "Patient", age: "Forty" },
          evidence: [
            { field: "appearance", sourceId, quote },
            { field: "personality", sourceId, quote },
            { field: "age", sourceId, quote: "A child asked a question." },
          ],
        }] })
      }, reply,
    ], { context: { includeCharacters: true } })
  }
  const discarded = await draft("Discarded chapter")
  const [discardedChapter, discardedNote] = discarded.changes
  assert.deepEqual(discardedNote.after, { appearance: "Black coat" })
  assert.equal((await apply(discarded, [discardedNote])).status, 409)
  assert.equal((await api("PATCH", `/ai/agent/${discarded.id}`, { novelId, op: "reject", changeId: discardedChapter.id })).status, 200)
  assert.equal((await apply(discarded, [discardedNote])).status, 409)
  const partial = await draft("Partially accepted chapter")
  const [partialChapter, partialNote] = partial.changes
  const { build } = await import("esbuild")
  const diffBundle = await build({ entryPoints: [path.join(root, "src/yanfield/lib/diff/blocks.ts")], bundle: true, platform: "node", format: "esm", write: false })
  const { diffBlocks, applyBlockDiff } = await import(`data:text/javascript;base64,${Buffer.from(diffBundle.outputFiles[0].text).toString("base64")}`)
  const onlyQuestion = diffBlocks("", partialChapter.after.content).items.find((item) => item.afterText === "A child asked a question.").id
  const partialApply = await api("POST", `/ai/agent/${partial.id}/apply`, {
    novelId, selections: [{ id: partialChapter.id, blocks: [onlyQuestion] }, { id: partialNote.id }],
  })
  assert.equal(partialApply.status, 409)
  assert.equal((await api("GET", `/ai/agent/${partial.id}?novelId=${novelId}`)).data.changes[0].state, "pending")
  const existingSource = await agentRun("Revise a chapter and create a location card from the prose", [
    tool("read", { kind: "chapter", id: localChapter.id }),
    tool("edit_prose", { id: localChapter.id, mode: "rewrite", instruction: "Expand the chapter", organizeNotes: true }),
    "She lives in the village.\n" + "Another passage. ".repeat(20),
    (messages) => {
      const [{ id: sourceId }] = JSON.parse(messages.at(-1).content[0].text).sources
      return JSON.stringify({ cards: [{
        kind: "location", fields: { name: "The village", summary: "Where she lives" },
        evidence: [{ field: "summary", sourceId, quote: "She lives in the village." }],
      }] })
    }, reply,
  ], { chapterId: localChapter.id, context: { includeWorld: true } })
  const [pendingProse, independentNote] = existingSource.changes
  assert.equal(pendingProse.state, "pending")
  assert.equal((await apply(existingSource, [independentNote])).status, 200)
  assert.equal((await api("GET", `/chapters/${localChapter.id}`)).data.content, localChapter.content)
  const oldDraft = await draft("Accepted chapter")
  const accepted = await agentRun("Change this sentence in the draft and carry over the character update", [
    tool("read", { kind: "chapter", id: oldDraft.changes[0].id }),
    tool("edit_prose", { id: oldDraft.changes[0].id, mode: "patch", instruction: "Refine it", reviseDependentNotes: true,
      edits: [{ original: "A child asked a question.", replacement: "A child raised a hand." }] }),
    reply,
  ], { previousRunId: oldDraft.id })
  assert.equal(accepted.changes[1].evidence[0].sourceId, accepted.changes[0].id)
  assert.equal((await apply(accepted, [...accepted.changes].reverse())).status, 200)
  assert.equal((await apply(accepted, [...accepted.changes].reverse())).status, 200)
  assert.equal((await api("GET", `/characters/${character.id}`)).data.appearance, "Black coat")
  assert.equal((await api("POST", `/ai/agent/${accepted.id}/apply`, { novelId, op: "undo" })).status, 200)
  assert.equal((await api("GET", `/characters/${character.id}`)).data.appearance, "")
  const { data: disposable } = await api("POST", "/characters", { novelId, name: "Extra" })
  const deletion = await agentRun("Delete the Extra character card", [
    tool("read", { kind: "character", id: disposable.id }),
    tool("delete", { kind: "character", id: disposable.id }),
    reply,
  ], {})
  assert.equal((await api("GET", `/characters/${disposable.id}`)).status, 200)
  assert.equal((await apply(deletion, deletion.changes)).status, 200)
  assert.equal((await api("GET", `/characters/${disposable.id}`)).status, 404)
  assert.equal((await api("POST", `/ai/agent/${deletion.id}/apply`, { novelId, op: "undo" })).status, 200)
  assert.equal((await api("GET", `/characters/${disposable.id}`)).data.name, "Extra")

  const splitVolume = (await api("POST", "/volumes", { novelId, title: "Chapter operations fixture" })).data
  const fixtureChapter = async (title, content) =>
    (await api("POST", "/chapters", { novelId, volumeId: splitVolume.id, title, content })).data
  const readSaved = id => tool("read", { kind: "chapter", id })
  const getChapter = async id => (await api("GET", `/chapters/${id}`)).data
  const orderedChapters = async () => (await api("GET", `/novels/${novelId}/tree`)).data.volumes
    .find(volume => volume.id === splitVolume.id).chapters.map(chapter => chapter.id)
  const undo = run => api("POST", `/ai/agent/${run.id}/apply`, { novelId, op: "undo" })
  const head = "<p>The valley stayed quiet.</p>"
  const tail = "<p><strong>The bell</strong> rang at dawn.</p><blockquote><p>A new road.</p></blockquote>"
  const whole = head + "\n" + tail + "<p></p>"
  const splitSource = await fixtureChapter("Original split source", whole)
  const following = await fixtureChapter("Following chapter", "<p>Another day.</p>")
  const routed = await agentRun("拆章：从钟响那段开始另起一章", [
    (_messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "split_chapter"])
      return readSaved(splitSource.id)
    },
    tool("edit_prose", {
      id: splitSource.id, mode: "patch", instruction: "Wrong tool",
      edits: [{ original: "The valley stayed quiet.", replacement: "Wrong change." }],
    }),
    (messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "split_chapter"])
      assert.equal(JSON.parse(messages.findLast(message => message.role === "tool").content[0].text).error.code, "TOOL_NOT_ALLOWED")
      return tool("split_chapter", { reason: "另起一章", id: splitSource.id, anchor: "The bell rang", destination: { kind: "new", title: "Scoped split" } })
    },
    reply,
  ])
  assert.equal(routed.steps.find(step => step.tool === "edit_prose").status, "error")
  assert.equal(routed.incomplete, undefined)
  assert.equal(routed.changes.length, 1)
  assert.equal(routed.changes[0].chapterSplit.title, "Scoped split")
  assert.equal((await getChapter(splitSource.id)).content, whole)

  const splitRun = await agentRun("Split the original chapter at the bell", [
    readSaved(splitSource.id),
    tool("split_chapter", { id: splitSource.id, anchor: "The bell rang", destination: { kind: "new", title: "The bell" } }),
    reply,
  ])
  assert.equal(splitRun.changes.length, 1)
  assert.deepEqual(await orderedChapters(), [splitSource.id, following.id])
  const splitSelection = { id: splitRun.changes[0].id }
  const splitEndpoint = `/ai/agent/${splitRun.id}/apply`
  const applySplit = selections => api("POST", splitEndpoint, { novelId, selections })
  assert.equal((await applySplit([{ ...splitSelection, fields: ["content"] }])).status, 400)
  assert.equal((await applySplit([splitSelection, { id: "missing-change" }])).status, 400)
  assert.equal((await getChapter(splitSource.id)).content, whole)
  assert.deepEqual(await orderedChapters(), [splitSource.id, following.id])
  const committedSplit = await applySplit([splitSelection])
  assert.equal(committedSplit.status, 200)
  const secondHalfId = committedSplit.data.changes[0].chapterSplit.saved.id
  assert.deepEqual(await orderedChapters(), [splitSource.id, secondHalfId, following.id])
  assert.equal((await getChapter(splitSource.id)).content + (await getChapter(secondHalfId)).content, whole)
  assert.equal((await applySplit([splitSelection])).status, 200)
  assert.equal((await undo(splitRun)).status, 200)
  assert.deepEqual(await orderedChapters(), [splitSource.id, following.id])
  assert.equal((await getChapter(splitSource.id)).content, whole)

  const existingTail = await fixtureChapter("Existing second half", "<p>Carryover.</p>" + tail)
  const requestRepair = () => agentRun("Finish the split using the existing second half", [
    readSaved(splitSource.id), readSaved(existingTail.id),
    tool("split_chapter", { id: splitSource.id, anchor: "The bell rang", destination: { kind: "existing", id: existingTail.id } }),
    reply,
  ])
  const staleRepair = await requestRepair()
  assert.equal((await api("POST", `/chapters/${existingTail.id}/move`, { orderIndex: 0 })).status, 200)
  assert.equal((await apply(staleRepair, staleRepair.changes)).status, 409)
  assert.equal((await getChapter(splitSource.id)).content, whole)
  const repair = await requestRepair()
  assert.equal((await apply(repair, repair.changes)).status, 200)
  assert.deepEqual(await orderedChapters(), [splitSource.id, existingTail.id, following.id])
  assert.equal((await getChapter(splitSource.id)).content, head)
  assert.equal((await getChapter(existingTail.id)).content, existingTail.content)
  assert.equal((await undo(repair)).status, 200)
  assert.equal((await getChapter(splitSource.id)).content, whole)
  assert.deepEqual(await orderedChapters(), [existingTail.id, splitSource.id, following.id])

  const move = await agentRun("Move and rename the existing second half", [
    readSaved(existingTail.id), readSaved(following.id),
    tool("move_chapter", { id: existingTail.id, anchorId: following.id, placement: "after", title: "Moving chapter" }),
    reply,
  ])
  assert.equal((await apply(move, move.changes)).status, 200)
  assert.deepEqual(await orderedChapters(), [splitSource.id, following.id, existingTail.id])
  assert.equal((await getChapter(existingTail.id)).title, "Moving chapter")
  assert.equal((await undo(move)).status, 200)
  assert.deepEqual(await orderedChapters(), [existingTail.id, splitSource.id, following.id])
  const otherVolume = (await api("POST", "/volumes", { novelId, title: "Move destination fixture" })).data
  const crossAnchor = (await api("POST", "/chapters", { novelId, volumeId: otherVolume.id, title: "Cross-volume anchor" })).data
  const crossMove = await agentRun("Move chapter: Move the second half to the other volume", [
    (_messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "move_chapter"])
      return readSaved(existingTail.id)
    }, readSaved(crossAnchor.id),
    tool("move_chapter", { id: existingTail.id, anchorId: crossAnchor.id, placement: "after" }), reply,
  ])
  assert.equal((await apply(crossMove, crossMove.changes)).status, 200)
  assert.deepEqual(await orderedChapters(), [splitSource.id, following.id])
  assert.equal((await getChapter(existingTail.id)).volumeId, otherVolume.id)
  assert.equal((await getChapter(existingTail.id)).orderIndex, 1)
  assert.equal((await undo(crossMove)).status, 200)
  assert.deepEqual(await orderedChapters(), [existingTail.id, splitSource.id, following.id])
  const rename = await agentRun("重命名章节：改名为 Second half renamed", [
    (_messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "rename_chapter"])
      return readSaved(existingTail.id)
    }, tool("rename_chapter", { id: existingTail.id, title: "Second half renamed" }), reply,
  ])
  assert.equal((await apply(rename, rename.changes)).status, 200)
  assert.equal((await getChapter(existingTail.id)).title, "Second half renamed")
  assert.deepEqual(await orderedChapters(), [existingTail.id, splitSource.id, following.id])
  assert.equal((await undo(rename)).status, 200)
  const removeChapter = id => agentRun("Delete chapter: Delete this saved chapter", [
    (_messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "delete_chapter"])
      return readSaved(id)
    }, tool("delete_chapter", { id }), reply,
  ])
  const deleteRun = await removeChapter(existingTail.id)
  assert.equal((await apply(deleteRun, deleteRun.changes)).status, 200)
  assert.equal((await api("GET", `/chapters/${existingTail.id}`)).status, 404)
  assert.equal((await undo(deleteRun)).status, 200)
  assert.equal((await getChapter(existingTail.id)).content, existingTail.content)
  assert.deepEqual(await orderedChapters(), [existingTail.id, splitSource.id, following.id])
  const lateBlockedDelete = await removeChapter(existingTail.id)
  assert.equal((await api("PATCH", `/chapters/${existingTail.id}/blueprint`, { goal: "A linked blueprint" })).status, 200)
  const blockedDelete = await removeChapter(existingTail.id)
  assert.deepEqual(blockedDelete.changes[0].chapterDirectory.blockers, ["章纲"])
  assert.equal((await apply(lateBlockedDelete, lateBlockedDelete.changes)).status, 409)
  assert.equal((await apply(blockedDelete, blockedDelete.changes)).status, 409)
  assert.equal((await getChapter(existingTail.id)).content, existingTail.content)
  const backupSplit = await requestRepair()
  const removedForBackup = (await api("POST", "/chapters", {
    novelId, volumeId: otherVolume.id, title: "Deleted chapter in backup", content: "<p>Restore me.</p>",
  })).data
  const historyProtected = await api("POST", `/chapters/${removedForBackup.id}/versions`, {
    expectedUpdatedAt: removedForBackup.updatedAt,
  })
  assert.equal(historyProtected.status, 201)
  const blockedByHistory = await removeChapter(removedForBackup.id)
  assert.deepEqual(blockedByHistory.changes[0].chapterDirectory.blockers, ["章节版本历史"])
  assert.equal((await apply(blockedByHistory, blockedByHistory.changes)).status, 409)
  assert.equal((await api("DELETE", `/chapters/${removedForBackup.id}/versions/${historyProtected.data.id}`)).status, 200)
  const backupDeletion = await removeChapter(removedForBackup.id)
  assert.equal((await apply(backupDeletion, backupDeletion.changes)).status, 200)

  const pairVolume = (await api("POST", "/volumes", { novelId, title: "Paired operations fixture" })).data
  const pairChapter = async (title, content) =>
    (await api("POST", "/chapters", { novelId, volumeId: pairVolume.id, title, content })).data
  const firstPair = await pairChapter("First pair chapter", head + tail)
  const secondPair = await pairChapter("Second pair chapter", "<p>Wind at the window.</p><p>Then a knock.</p>")
  const thirdPair = await pairChapter("Third pair chapter", "<p>Final chapter.</p>")
  const pairOrder = async () => (await api("GET", `/novels/${novelId}/tree`)).data.volumes
    .find(volume => volume.id === pairVolume.id).chapters.map(chapter => chapter.id)
  const mergePair = (secondId = secondPair.id) => agentRun("Merge chapters: Join the first two chapters", [
    (_messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "merge_chapters"])
      return readSaved(firstPair.id)
    }, readSaved(secondId),
    tool("merge_chapters", { id: firstPair.id, secondId, title: "Combined pair" }), reply,
  ])
  const nonAdjacentMerge = await mergePair(thirdPair.id)
  assert.equal(nonAdjacentMerge.changes.length, 0)
  assert.equal(nonAdjacentMerge.incomplete, 1)
  const merge = await mergePair()
  assert.equal(merge.changes.length, 1)
  assert.deepEqual(await pairOrder(), [firstPair.id, secondPair.id, thirdPair.id])
  assert.equal((await apply(merge, merge.changes)).status, 200)
  assert.deepEqual(await pairOrder(), [firstPair.id, thirdPair.id])
  assert.equal((await getChapter(firstPair.id)).content, firstPair.content + secondPair.content)
  assert.equal((await getChapter(firstPair.id)).title, "Combined pair")
  assert.equal((await undo(merge)).status, 200)
  assert.deepEqual(await pairOrder(), [firstPair.id, secondPair.id, thirdPair.id])
  assert.equal((await getChapter(firstPair.id)).content, firstPair.content)
  assert.equal((await getChapter(secondPair.id)).content, secondPair.content)

  const earlyMerge = await mergePair()
  await api("PATCH", `/chapters/${secondPair.id}/blueprint`, { goal: "Linked data must survive." })
  assert.equal((await apply(earlyMerge, earlyMerge.changes)).status, 409)
  assert.deepEqual((await mergePair()).changes[0].chapterPair.blockers, ["章纲"])
  assert.deepEqual(await pairOrder(), [firstPair.id, secondPair.id, thirdPair.id])

  const movePair = () => agentRun("跨章移动段落：把第一章最后两段放到敲门前", [
    (_messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "move_chapter_blocks"])
      return readSaved(firstPair.id)
    }, readSaved(secondPair.id),
    tool("move_chapter_blocks", { id: firstPair.id, secondId: secondPair.id, range: { edge: "end", count: 2 },
      insert: { anchor: "Then a knock.", placement: "before" } }), reply,
  ])
  const transfer = await movePair()
  assert.equal((await api("POST", `/ai/agent/${transfer.id}/apply`, {
    novelId, selections: [{ id: transfer.changes[0].id }, { id: "missing-change" }],
  })).status, 400)
  assert.equal((await getChapter(firstPair.id)).content, firstPair.content)
  assert.equal((await getChapter(secondPair.id)).content, secondPair.content)
  assert.equal((await apply(transfer, transfer.changes)).status, 200)
  assert.equal((await getChapter(firstPair.id)).content, head)
  assert.equal((await getChapter(secondPair.id)).content, "<p>Wind at the window.</p>" + tail + "<p>Then a knock.</p>")
  assert.deepEqual(await pairOrder(), [firstPair.id, secondPair.id, thirdPair.id])
  assert.equal((await undo(transfer)).status, 200)
  assert.equal((await getChapter(firstPair.id)).content, firstPair.content)
  assert.equal((await getChapter(secondPair.id)).content, secondPair.content)
  const staleTransfer = await movePair()
  await api("PATCH", `/chapters/${secondPair.id}`, { content: secondPair.content + "<p>Author addition.</p>" })
  assert.equal((await apply(staleTransfer, staleTransfer.changes)).status, 409)
  assert.equal((await getChapter(firstPair.id)).content, firstPair.content)
  const consumedPair = await pairChapter("Second chapter of backup merge", "<p>Restore this chapter after import.</p>")
  const pairBackupMerge = await agentRun("Merge chapters: Join the backup pair", [
    readSaved(thirdPair.id), readSaved(consumedPair.id),
    tool("merge_chapters", { id: thirdPair.id, secondId: consumedPair.id, title: "Backup merge" }), reply,
  ])
  assert.equal((await apply(pairBackupMerge, pairBackupMerge.changes)).status, 200)

  const batchVolume = (await api("POST", "/volumes", { novelId, title: "Batch repair fixture" })).data
  const land = "<p>They crossed the hills.</p>"
  const landTail = "<p><em>Riverside.</em></p><p>Marsh berries.</p>"
  const secondTail = "<p>The bridge opened.</p><p>A new road waited.</p>"
  const batchFixtures = [
    ["Chapter 1 · Leaving", land + "\n" + landTail + "<p></p>"],
    ["Chapter 2 · River", "<p>From the road.</p>" + landTail],
    ["Chapter 2 · Bridge", head + secondTail],
    ["Chapter 3 · Departure", "<p>The group left.</p>"],
    ["Chapter 3 · Crossing", "<p>It had been a quiet day.</p>" + secondTail],
  ]
  const batchChapters = []
  for (const [title, content] of batchFixtures) {
    batchChapters.push((await api("POST", "/chapters", { novelId, volumeId: batchVolume.id, title, content })).data)
  }
  const [landSource, landCopy, bridgeSource, departure, bridgeCopy] = batchChapters
  const batchArgs = {
    changes: [
      { id: landSource.id, duplicateTailIn: landCopy.id },
      { id: bridgeSource.id, duplicateTailIn: bridgeCopy.id, title: "Chapter 3 · Bridge" },
      { id: bridgeCopy.id, title: "Chapter 4 · Crossing" },
      { id: departure.id, title: "Chapter 5 · Departure", summary: "The group departs." },
    ],
    moves: [{ id: bridgeCopy.id, anchorId: departure.id, placement: "before" }],
  }
  const batchText = "批量整理章节：完成两处拆章并整理顺序和章名"
  const runBatch = (args, retryReason = false) => agentRun(batchText, [
    (_messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "organize_chapters"])
      return readSaved(landSource.id)
    },
    ...batchChapters.slice(1).map(chapter => readSaved(chapter.id)),
    ...(retryReason ? [
      tool("organize_chapters", { ...args, reason: "Earlier discussion" }),
      messages => {
        const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
        assert.equal(receipt.reasonExample, batchText)
        return tool("organize_chapters", args)
      },
    ] : [tool("organize_chapters", args)]),
    reply,
  ])
  const batchState = async () => (await api("GET", `/novels/${novelId}/tree`)).data.volumes
    .find(volume => volume.id === batchVolume.id).chapters.map(({ id, title, content, summary }) => ({ id, title, content, summary }))
  const beforeBatch = await batchState()
  const notDuplicated = await runBatch({ changes: [{ id: landSource.id, duplicateTailIn: departure.id }], moves: [] })
  assert.equal(notDuplicated.changes.length, 0)
  const organized = await runBatch(batchArgs, true)
  assert.equal(organized.incomplete, undefined)
  assert.equal(organized.changes.length, 1)
  assert.deepEqual(organized.changes[0].chapterBatch.entries.filter(entry => entry.removedBlocks).map(entry => entry.removedBlocks), [2, 2])
  assert.deepEqual(await batchState(), beforeBatch)

  assert.equal((await apply(organized, organized.changes)).status, 200)
  const afterBatch = await batchState()
  assert.deepEqual(afterBatch.map(chapter => chapter.id), [landSource.id, landCopy.id, bridgeSource.id, bridgeCopy.id, departure.id])
  assert.deepEqual(afterBatch.map(chapter => chapter.title), [landSource.title, landCopy.title, "Chapter 3 · Bridge", "Chapter 4 · Crossing", "Chapter 5 · Departure"])
  assert.deepEqual(afterBatch.map(chapter => chapter.content), [land, landCopy.content, head, bridgeCopy.content, departure.content])
  assert.equal(afterBatch.at(-1).summary, "The group departs.")
  assert.equal((await undo(organized)).status, 200)
  assert.deepEqual(await batchState(), beforeBatch)
  const staleBatch = await runBatch(batchArgs)
  await api("PATCH", `/chapters/${landCopy.id}`, { content: "<p>Changed by the author.</p>" })
  assert.equal((await apply(staleBatch, staleBatch.changes)).status, 409)
  assert.equal((await getChapter(landSource.id)).content, landSource.content)
  assert.equal((await getChapter(departure.id)).title, departure.title)

  await api("PATCH", `/chapters/${landCopy.id}`, { content: landCopy.content })
  const appendedTransition = "The sun was already high."
  const extended = await agentRun("批量整理章节：两处截尾，补过渡，再填写摘要", [
    tool("organize_chapters", {
      changes: [{ id: landSource.id, duplicateTailIn: landCopy.id }, { id: departure.id, title: "Chapter 5 · Departure" }],
      moves: [{ id: bridgeCopy.id, anchorId: departure.id, placement: "before" }],
    }),
    tool("organize_chapters", { changes: [
      { id: bridgeSource.id, duplicateTailIn: bridgeCopy.id },
      { id: landSource.id, transition: { edge: "end", text: appendedTransition } },
    ] }),
    readSaved(landSource.id),
    messages => {
      const receipts = messages.filter(message => message.role === "tool").map(message => JSON.parse(message.content[0].text))
      assert.equal(receipts[0].changeId, receipts[1].changeId)
      assert.equal(receipts.at(-1).content, land + "<p>" + appendedTransition + "</p>")
      assert.equal(receipts.at(-1).pendingBatch, true)
      return tool("organize_chapters", { changes: [{ id: landSource.id, summary: "They crossed the hills before noon." }] })
    },
    reply,
  ])
  assert.equal(extended.incomplete, undefined)
  assert.equal(extended.changes.length, 1)
  assert.equal((await apply(extended, extended.changes)).status, 200)
  assert.equal((await getChapter(landSource.id)).content, land + "<p>" + appendedTransition + "</p>")
  assert.equal((await getChapter(bridgeSource.id)).content, head)
  assert.equal((await getChapter(landSource.id)).summary, "They crossed the hills before noon.")
  assert.equal((await undo(extended)).status, 200)
  assert.deepEqual(await batchState(), beforeBatch)

  const mixedRecovery = await agentRun("删掉《Leaving》与《River》重复的章尾，把《River》首句的 road 改成 harbor，并填写它的摘要", [
    readSaved(landSource.id),
    readSaved(landCopy.id),
    tool("edit_prose", { id: landSource.id, mode: "patch", instruction: "Delete the duplicated ending",
      edits: [{ original: "Riverside.\nMarsh berries.", replacement: "" }] }),
    messages => {
      const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
      assert.equal(receipt.error.code, "PATCH_NOT_LOCATED")
      assert.deepEqual(receipt.forDuplicatedTail.changes, [{ id: landSource.id, duplicateTailIn: landCopy.id }])
      return tool("edit_prose", { id: landCopy.id, mode: "patch", instruction: "Correct one word",
        edits: [{ original: "From the road.", replacement: "From the harbor." }] })
    },
    readSaved(landCopy.id),
    messages => {
      const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
      assert.match(receipt.content, /From the harbor\./)
      return tool("organize_chapters", { changes: [
        { id: landSource.id, duplicateTailIn: landCopy.id },
        { id: landCopy.id, summary: "The party left from the harbor." },
      ] })
    },
    tool("edit_prose", { id: landCopy.id, mode: "patch", instruction: "Adjust the punctuation in the same draft",
      edits: [{ original: "From the harbor.", replacement: "From the harbor!" }] }),
    reply,
  ])
  assert.equal(mixedRecovery.incomplete, undefined)
  assert.deepEqual(mixedRecovery.changes.map(change => change.state), ["rejected", "pending"])
  assert.equal((await apply(mixedRecovery, mixedRecovery.changes.filter(change => change.state === "pending"))).status, 200)
  assert.equal((await getChapter(landSource.id)).content, land)
  assert.equal((await getChapter(landCopy.id)).content, landCopy.content.replace("From the road.", "From the harbor!"))
  assert.equal((await getChapter(landCopy.id)).summary, "The party left from the harbor.")
  assert.equal((await undo(mixedRecovery)).status, 200)
  assert.deepEqual(await batchState(), beforeBatch)

  const outlineTarget = tool("write", { items: [{ kind: "blueprint", id: landSource.id, sourceChapterId: landSource.id,
    fields: { goal: "Show the party crossing the hills before noon." } }] })
  const outlineAfterTrim = await agentRun("截去重复章尾，并根据修改后的原章填写章纲", [
    tool("organize_chapters", { changes: [{ id: landSource.id, duplicateTailIn: landCopy.id }] }),
    outlineTarget,
    messages => {
      const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
      assert.deepEqual(receipt.items[0].nextRead, { kind: "chapter", id: landSource.id, offset: 0 })
      return tool("read", { kind: "chapter", id: landSource.id, offset: 8 })
    },
    messages => {
      const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
      assert.equal(receipt.nextOffset, 0)
      return tool("read", { kind: "chapter", id: landSource.id, offset: 0, limit: 12 })
    },
    messages => {
      const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
      assert.equal(receipt.contentTotal, land.length)
      assert.equal(receipt.nextOffset, null)
      return outlineTarget
    },
    reply,
  ])
  assert.equal(outlineAfterTrim.incomplete, undefined)
  assert.deepEqual(outlineAfterTrim.changes.map(change => change.kind), ["chapter", "blueprint"])
  assert.equal((await apply(outlineAfterTrim, outlineAfterTrim.changes)).status, 200)
  assert.equal((await getChapter(landSource.id)).content, land)
  assert.equal((await api("GET", `/chapters/${landSource.id}/blueprint`)).data.goal, "Show the party crossing the hills before noon.")
  assert.equal((await undo(outlineAfterTrim)).status, 200)

  const richText = '<ul><li><p>One</p><ul><li><p>Nested</p></li></ul></li></ul><blockquote><p>Quote</p></blockquote><hr>'
  const original = richText + "<p>She  paused.</p><p>End.</p>"
  const revised = richText + "<p>She paused.</p><p>New ending.</p>"
  const diff = diffBlocks(original, revised)
  assert.equal(diff.items.length, 2)
  assert.equal(applyBlockDiff(original, diff, [diff.items[0].id]), richText + "<p>She paused.</p><p>End.</p>")

  await checkBackups({
    call, api, dbPath, novelId, chapter, qaVolume, archive, session, attemptedAgain, scriptedReplies,
    chapterOperations: { backupSplit, backupDeletion, pairBackupMerge },
    async restart() {
      const freshHost = await import(`${pathToFileURL(path.join(root, "dist", "host.js")).href}?restart-after-restore`)
      freshHost.apply(ctx)
      handler = freshHost.createHttpHandler()
    },
  })

  console.log(`[dsh-clio] smoke ok (${payload.items.length} novels, volumes, archives, settings restart, model sync, session retry, local edits, blueprint pagination, candidate revisions, stale review, source evidence, partial apply and undo)`)
} finally {
  try {
    await rm(dir, { recursive: true, force: true })
  } catch {
    // Windows 上 SQLite 句柄要等进程退出才放开，临时目录留着无妨。
  }
}
