import { execFile } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { ApiError } from "../api-utils"

const run = promisify(execFile)

const RELEASE = "v11.3.2"
const ASSETS: Record<string, string> = {
  "darwin-arm64": "osx-arm64.zip",
  "darwin-x64": "osx-x64.zip",
  "linux-x64": "linux-x64.tar.gz",
  "linux-arm64": "linux-arm64.tar.gz",
  "win32-x64": "win-x64.zip",
  "win32-arm64": "win-arm64.zip",
}

const HOME = os.homedir()
export const WEBREAPER_DIR = path.join(HOME, ".dsh", "skills", "webreaper")

async function exists(p: string): Promise<boolean> {
  return fs.access(p).then(() => true, () => false)
}

/** 安装包解压后是嵌套目录，递归找可执行文件。 */
async function findBinary(dir: string, depth = 0): Promise<string | null> {
  if (depth > 3) return null
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      const nested = await findBinary(full, depth + 1)
      if (nested) return nested
      continue
    }
    if (entry.name === "webreaper" || entry.name === "webreaper.exe") return full
  }
  return null
}

/** Playwright 新版把 macOS 构建放在 chrome-mac/，WebReaper 期待 chrome-mac-arm64/，补个链接。 */
async function fixMacBrowserLayout(): Promise<void> {
  if (process.platform !== "darwin") return
  const root = path.join(HOME, ".webreaper", "browsers")
  const entries = await fs.readdir(root).catch(() => [])
  for (const entry of entries) {
    if (!entry.startsWith("chromium-")) continue
    const base = path.join(root, entry)
    const legacy = path.join(base, "chrome-mac")
    const expected = path.join(base, "chrome-mac-arm64")
    if ((await exists(legacy)) && !(await exists(expected))) {
      await fs.symlink("chrome-mac", expected).catch(() => undefined)
    }
  }
}

/**
 * 下载 WebReaper 单文件版（约 6MB）到 ~/.dsh/skills/webreaper/bin，并顺带装它自带的浏览器。
 * 浏览器下载失败也保留命令行工具，直连能抓的页面照样能用。
 */
export async function installWebReaper(): Promise<{ dir: string; browser: boolean }> {
  const asset = ASSETS[`${process.platform}-${process.arch}`]
  if (!asset) throw new ApiError("这台机器的系统或芯片暂时没有现成的安装包", 400)
  const bin = path.join(WEBREAPER_DIR, "bin")
  await fs.mkdir(bin, { recursive: true })
  const tmp = path.join(os.tmpdir(), `webreaper-${Date.now()}`)
  await fs.mkdir(tmp, { recursive: true })
  const url = `https://github.com/alex-on-ai/WebReaper/releases/download/${RELEASE}/webreaper-${RELEASE}-${asset}`
  const response = await fetch(url, { redirect: "follow" }).catch(() => null)
  if (!response || !response.ok) throw new ApiError(`下载失败（HTTP ${response?.status ?? 0}）`, 502)
  const archive = path.join(tmp, asset)
  await fs.writeFile(archive, Buffer.from(await response.arrayBuffer()))
  if (asset.endsWith(".zip")) {
    if (process.platform === "win32") {
      await run("powershell.exe", ["-NoProfile", "-Command", `Expand-Archive -LiteralPath '${archive}' -DestinationPath '${tmp}' -Force`], {
        timeout: 180_000,
      })
    } else {
      await run("unzip", ["-q", archive, "-d", tmp], { timeout: 180_000 })
    }
  } else {
    await run("tar", ["-xzf", archive, "-C", tmp], { timeout: 180_000 })
  }
  const found = await findBinary(tmp)
  if (!found) throw new ApiError("安装包里没找到 webreaper 可执行文件", 500)
  const target = path.join(bin, process.platform === "win32" ? "webreaper.exe" : "webreaper")
  await fs.copyFile(found, target)
  await fs.chmod(target, 0o755).catch(() => undefined)
  await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined)
  const browser = await run(target, ["browser", "install"], { timeout: 900_000 })
    .then(() => true)
    .catch(() => false)
  if (browser) await fixMacBrowserLayout().catch(() => undefined)
  return { dir: WEBREAPER_DIR, browser }
}
