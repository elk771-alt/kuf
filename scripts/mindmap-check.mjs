/**
 * 脑图布局的单元测试：层级、排序、展开、连线数量。
 * 纯函数，不依赖浏览器与数据库。
 */
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "clio-mindmap-"))
const outfile = path.join(dir, "mindmap-layout.mjs")
await build({
  entryPoints: [path.join(root, "src", "yanfield", "lib", "mindmap-layout.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile,
  logLevel: "silent",
})
const { layoutMindMap } = await import(pathToFileURL(outfile).href)
await rm(dir, { recursive: true, force: true })

const base = {
  novelId: "nov_1",
  title: "潮信",
  volumes: [
    {
      id: "vol_b",
      title: "第二卷",
      orderIndex: 1,
      chapters: [{ id: "chap_3", title: "第三章", orderIndex: 0, wordCount: 900 }],
    },
    {
      id: "vol_a",
      title: "第一卷",
      orderIndex: 0,
      chapters: [
        { id: "chap_1", title: "第一章", orderIndex: 0, wordCount: 1200 },
        { id: "chap_2", title: "第二章", orderIndex: 1, wordCount: 800 },
      ],
    },
  ],
  looseChapters: [],
  blocks: {
    chap_1: [
      { id: "b1", ordinal: 0, type: "p", preview: "第一段" },
      { id: "b2", ordinal: 1, type: "p", preview: "第二段" },
      { id: "b3", ordinal: 2, type: "blockquote", preview: "第三段" },
    ],
  },
  expanded: new Set(["chap_1"]),
}

const result = layoutMindMap(base)
const byId = new Map(result.nodes.map((node) => [node.id, node]))
const rootNode = byId.get("root:nov_1")
const volA = byId.get("vol:vol_a")
const volB = byId.get("vol:vol_b")
const chapter1 = byId.get("chap:chap_1")
const chapter2 = byId.get("chap:chap_2")
const chapter3 = byId.get("chap:chap_3")
const blocks = ["b1", "b2", "b3"].map((id) => byId.get(`block:chap_1:${id}`))

// 1. 卷按 orderIndex 排序，深度与横向位置递增
assert.ok(volA && volB && volA.y < volB.y, "卷按 orderIndex 从上到下")
assert.equal(volA.depth, 1)
assert.equal(chapter1.depth, 2)
assert.equal(blocks[0].depth, 3)
assert.ok(volA.x > rootNode.x && chapter1.x > volA.x && blocks[0].x > chapter1.x)

// 2. 展开的章显示段落，且段落纵向等距
assert.deepEqual(blocks.map((block) => block.y), [chapter1.y - 74, chapter1.y, chapter1.y + 74])
assert.equal(volA.y, (chapter1.y + chapter2.y) / 2, "卷居中于两个章")
assert.equal(chapter3.depth, 2, "第二卷的章仍在深度 2")

// 3. 折叠时不出现段落
const collapsed = layoutMindMap({ ...base, expanded: new Set() })
assert.equal(collapsed.nodes.filter((node) => node.kind === "block").length, 0)
assert.equal(collapsed.nodes.filter((node) => node.kind === "chapter").length, 3)

// 4. 连线数 = 节点数 - 1，且根没有父节点
assert.equal(result.links.length, result.nodes.length - 1)
assert.equal(rootNode.parentId, null)
assert.equal(result.links.filter((link) => link.from === rootNode.id).length, 2, "根连接两卷")

// 5. 高度与宽度覆盖所有节点
for (const node of result.nodes) {
  assert.ok(node.x + node.w <= result.width, `${node.id} 不越界`)
  assert.ok(node.y + node.h <= result.height, `${node.id} 不越界`)
}

// 6. 未分卷章节归入虚拟卷
const loose = layoutMindMap({ ...base, volumes: [], looseChapters: [{ id: "chap_x", title: "散章", orderIndex: 0, wordCount: 10 }] })
assert.ok(loose.nodes.some((node) => node.kind === "volume" && node.id.includes("loose:")), "未分卷章节有虚拟卷")
assert.ok(loose.nodes.some((node) => node.id === "chap:chap_x"))

console.log("mindmap-check ok: 层级、排序、展开、折叠、连线与边界全部通过")
