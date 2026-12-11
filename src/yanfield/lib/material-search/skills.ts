import { execFile } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { ApiError } from "../api-utils"

const run = promisify(execFile)

/** 默认的抓取技能来源：Firecrawl → Jina Reader 三级回退，网页转 Markdown。 */
export const CRAWLER_SKILL_REPO = "https://github.com/gn00678465/crawler-skill"

export interface SkillInfo {
  name: string
  description: string
  dir: string
}

/** DSH 与常见 agent 的技能目录；存在哪个用哪个，都不存在时安装用第一个。 */
function skillRoots(): string[] {
  const home = os.homedir()
  return [
    path.join(home, ".dsh", "skills"),
    path.join(home, ".hermes", "skills"),
    path.join(home, ".claude", "skills"),
    path.join(home, ".codex", "skills"),
  ]
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory()
  } catch {
    return false
  }
}

async function readFront(text: string, key: string): Promise<string> {
  const match = text.match(new RegExp(`^${key}:\\s*(.+)$`, "im"))
  return match ? match[1].trim().replace(/^["']|["']$/g, "") : ""
}

/** 递归找 SKILL.md（常见：root/SKILL.md 或 root/skills/name/SKILL.md）。 */
async function findSkillFiles(dir: string, depth = 0): Promise<string[]> {
  if (depth > 3) return []
  let entries: string[] = []
  try {
    entries = await fs.readdir(dir)
  } catch {
    return []
  }
  const found: string[] = []
  for (const entry of entries) {
    if (entry.startsWith(".") || entry === "node_modules") continue
    const full = path.join(dir, entry)
    if (!(await isDir(full))) continue
    const skill = path.join(full, "SKILL.md")
    if (await fs.access(skill).then(() => true, () => false)) {
      found.push(skill)
      continue
    }
    found.push(...(await findSkillFiles(full, depth + 1)))
  }
  return found
}

export async function listCrawlSkills(): Promise<SkillInfo[]> {
  const skills: SkillInfo[] = []
  for (const root of skillRoots()) {
    if (!(await isDir(root))) continue
    for (const file of await findSkillFiles(root, 0)) {
      const dir = path.dirname(file)
      if (skills.some((skill) => skill.dir === dir)) continue
      const text = await fs.readFile(file, "utf8").catch(() => "")
      const name = (await readFront(text, "name")) || path.basename(dir)
      const description = (await readFront(text, "description")).slice(0, 240)
      skills.push({ name, description, dir })
    }
  }
  return skills
}

const CRAWL_RE = /crawl|抓取|网页读取|web-access|blocked-page|headless-browser|firecrawl|jina/i

export async function findCrawlerSkill(): Promise<SkillInfo | null> {
  const skills = await listCrawlSkills()
  return skills.find((skill) => CRAWL_RE.test(`${skill.name} ${skill.description}`) && /crawl|web-access|blocked-page-recovery|headless-browser/i.test(skill.name)) ?? skills.find((skill) => CRAWL_RE.test(`${skill.name} ${skill.description}`)) ?? null
}

function assertGithub(url: string): URL {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new ApiError("技能地址格式不对，请填 GitHub 仓库地址")
  }
  if (parsed.protocol !== "https:" || !/^(www\.)?github\.com$/i.test(parsed.hostname)) {
    throw new ApiError("只支持从 github.com 安装技能")
  }
  return parsed
}

/**
 * 从 GitHub 装抓取技能：浅克隆 → 找到 SKILL.md → 复制进技能目录。
 * 已经装过就返回 existing，不覆盖作者本地的修改。
 */
export async function installCrawlerSkill(repoUrl = CRAWLER_SKILL_REPO): Promise<{ installed: SkillInfo[]; existing: SkillInfo[] }> {
  const repo = assertGithub(repoUrl)
  const before = await findCrawlerSkill()
  const root = skillRoots().find((dir) => dir)!
  await fs.mkdir(root, { recursive: true })
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "clio-skill-"))
  try {
    try {
      await run("git", ["clone", "--depth", "1", repo.toString(), tmp], { timeout: 90_000, maxBuffer: 4 * 1024 * 1024 })
    } catch {
      throw new ApiError("下载技能失败，请检查网络或是否安装了 git")
    }
    const files = await findSkillFiles(tmp, 0)
    if (!files.length) throw new ApiError("这个仓库里没有找到 SKILL.md，可能不是技能仓库")
    const installed: SkillInfo[] = []
    for (const file of files) {
      const dir = path.dirname(file)
      const name = path.basename(dir)
      const target = path.join(root, name)
      if (await fs.access(target).then(() => true, () => false)) continue
      await fs.cp(dir, target, { recursive: true })
      const text = await fs.readFile(path.join(target, "SKILL.md"), "utf8").catch(() => "")
      installed.push({
        name: (await readFront(text, "name")) || name,
        description: (await readFront(text, "description")).slice(0, 240),
        dir: target,
      })
    }
    return { installed, existing: before ? [before] : [] }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
}
