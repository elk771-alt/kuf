// 只抓会导致运行期白屏的那类错误：未定义的标识符、在声明前使用。
// 全量类型检查会被 next/*、CSS module 等缺失类型淹没，所以这里按错误码过滤。
import { spawnSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const tsc = path.join(root, "node_modules", "typescript", "bin", "tsc")
const result = spawnSync(process.execPath, [tsc, "-p", path.join(root, "tsconfig.check.json"), "--pretty", "false"], {
  cwd: root,
  encoding: "utf8",
})
const output = `${result.stdout ?? ""}${result.stderr ?? ""}`
const fatal = output
  .split("\n")
  .filter((line) => /error TS(2304|2448|2454|2552):/.test(line))

if (fatal.length > 0) {
  console.error("type-check failed:")
  for (const line of fatal) console.error(`  ${line}`)
  process.exit(1)
}
console.log("type-check ok（无未定义/先用后声明）")
