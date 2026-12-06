/**
 * 顶层块切分器的单元测试（不依赖测试框架，失败即非零退出）。
 * 用 esbuild 现场把 TypeScript 打包成 ESM，再跑断言。
 */
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "clio-blocks-"))
const outfile = path.join(dir, "blocks.mjs")
await build({
  entryPoints: [path.join(root, "src", "yanfield", "lib", "blocks.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile,
  logLevel: "silent",
})
const blocks = await import(pathToFileURL(outfile).href)
await rm(dir, { recursive: true, force: true })

const { splitHtmlBlocks, ensureBlockIds, reorderBlockHtml, blocksWithIds, blockText, textHash } = blocks

// 1. 基础切分：段落、标题、引用、列表、分割线
const sample = [
  '<p data-block-id="b1">第一段</p>',
  '<h2 data-block-id="b2">标题</h2>',
  '<blockquote data-block-id="b3"><p>引用里还有 <strong>嵌套</strong> 段落</p></blockquote>',
  '<ul data-block-id="b4"><li>甲</li><li>乙</li></ul>',
  "<hr>",
].join("")
const parsed = splitHtmlBlocks(sample)
assert.equal(parsed.length, 5, `期望 5 块，实际 ${parsed.length}: ${parsed.map((b) => b.type).join(",")}`)
assert.deepEqual(parsed.map((b) => b.type), ["p", "h2", "blockquote", "ul", "hr"])
assert.deepEqual(parsed.map((b) => b.id), ["b1", "b2", "b3", "b4", null])
assert.equal(parsed[0].text, "第一段")
assert.equal(parsed[2].text, "引用里还有 嵌套 段落")
assert.equal(parsed[3].text, "甲乙")

// 2. 缺 ID 时补 ID，且幂等
const raw = "<p>甲</p><p>乙</p>"
const once = ensureBlockIds(raw)
assert.equal(once.changed, true)
assert.match(once.html, /data-block-id="b[0-9a-z]+"/)
const again = ensureBlockIds(once.html)
assert.equal(again.changed, false)
assert.equal(again.html, once.html)
assert.notEqual(splitHtmlBlocks(once.html)[0].id, splitHtmlBlocks(once.html)[1].id)

// 3. 换序：HTML 与文本都按新顺序拼回
const reordered = reorderBlockHtml(sample, ["b4", "b1", "b3", "b2", "hr-id"])
assert.equal(reordered, null, "顺序里混入不存在的 ID 必须拒绝")
const normalizedSample = ensureBlockIds(sample).html
const fixed = blocksWithIds(normalizedSample)
const hrId = fixed.blocks[4].id
const ok = reorderBlockHtml(normalizedSample, [hrId, "b1", "b2", "b3", "b4"])
assert.ok(ok, "合法排列应当成功")
const okBlocks = splitHtmlBlocks(ok)
assert.deepEqual(okBlocks.map((b) => b.type), ["hr", "p", "h2", "blockquote", "ul"])
assert.deepEqual(okBlocks.map((b) => b.text), ["", "第一段", "标题", "引用里还有 嵌套 段落", "甲乙"])
assert.equal(new Set(okBlocks.map((b) => b.id)).size, 5, "换序后 ID 必须保持不变")

// 4. 少给/多给 ID 都拒绝
assert.equal(reorderBlockHtml(normalizedSample, ["b1"]), null)
assert.equal(reorderBlockHtml(normalizedSample, ["b1", "b1", "b2", "b3", "b4"]), null)

// 5. 实体与行内标签
assert.equal(blockText("<p>A &amp; B &lt;C&gt; &nbsp; D</p>"), "A & B <C> D")
assert.equal(blockText("<p>  a <em>b</em>  c </p>"), "a b c")

// 6. 空内容
assert.deepEqual(splitHtmlBlocks(""), [])
assert.deepEqual(splitHtmlBlocks("   \n  "), [])
assert.equal(ensureBlockIds("").html, "")

// 7. 哈希稳定且不同文本不同值
assert.equal(textHash("abc"), textHash("abc"))
assert.notEqual(textHash("abc"), textHash("abd"))

console.log(`blocks-check ok: ${parsed.length} 种块、补 ID、换序与拒绝路径全部通过`)
