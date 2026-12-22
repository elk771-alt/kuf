/**
 * 客户端路由参数检查：页面能否从自定义地址解析出自己的 id。
 * 用 esbuild 现场把 TypeScript 打包成 ESM，再跑断言。
 */
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "clio-navigation-"))
const outfile = path.join(dir, "navigation.mjs")

try {
  await build({
    entryPoints: [path.join(root, "client", "shims", "navigation.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    logLevel: "silent",
  })
  const { readParams } = await import(pathToFileURL(outfile).href)
  assert.equal(readParams("/documents/doc_test").id, "doc_test", "文档详情页必须从地址取得文档 id")
  assert.deepEqual(readParams("/novel/novel_test"), { novelId: "novel_test", id: "novel_test" })
  assert.deepEqual(readParams("/library"), {})
} finally {
  await rm(dir, { recursive: true, force: true })
}

console.log("[dsh-clio] navigation-check ok (document route id)")
