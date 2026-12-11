import { htmlTitle, htmlToText } from "../materials"

import { execFile } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

/** 本机 Chromium 系浏览器的常见安装位置（headless 渲染兜底用）。 */
const CHROME_CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
]

function findChrome(): string | null {
  for (const candidate of CHROME_CANDIDATES) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      return candidate
    } catch {
      /* 换下一个 */
    }
  }
  return null
}

/** 本机有没有可用于渲染的 Chromium 系浏览器。 */
export function browserInfo(): { available: boolean; name: string; path: string } {
  const bin = findChrome()
  const name = bin ? (bin.match(/([^/\\]+)\.app/) ?? [])[1] ?? pathBasename(bin) : ""
  return { available: Boolean(bin), name, path: bin ?? "" }
}

function pathBasename(file: string): string {
  return file.split(/[\\/]/).pop() ?? file
}

/** 同一时间只跑一个渲染器，避免搜索时同时拉起十几个 Chrome。 */
let renderQueue: Promise<unknown> = Promise.resolve()

/** 找出本机装好的 WebReaper（用户自己装或从插件里装的）。 */
export function findWebReaper(): string | null {
  const home = os.homedir()
  const candidates = [
    path.join(home, ".dsh", "skills", "webreaper", "bin", "webreaper"),
    "/usr/local/bin/webreaper",
    "/opt/homebrew/bin/webreaper",
  ]
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      return candidate
    } catch {
      /* 换下一个 */
    }
  }
  // 也认版本目录 ~/.dsh/skills/webreaper/webreaper-v*/webreaper
  try {
    const base = path.join(home, ".dsh", "skills", "webreaper")
    for (const entry of fs.readdirSync(base)) {
      if (!entry.startsWith("webreaper-v")) continue
      const candidate = path.join(base, entry, "webreaper")
      try {
        fs.accessSync(candidate, fs.constants.X_OK)
        return candidate
      } catch {
        /* 继续找 */
      }
    }
  } catch {
    /* 没有这个目录 */
  }
  return null
}

/** 把网页转成 Markdown 里的常见标记去掉，只留可读正文。 */
function markdownToPlain(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*\|?\s*:?-{2,}.*$/gm, "")
    .replace(/\|/g, " ")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** 用 WebReaper 抓：自带浏览器渲染，输出干净的 Markdown，适合 JS 站点和反爬页面。 */
async function fetchWithWebReaper(url: string): Promise<{ text: string; title: string } | null> {
  const bin = findWebReaper()
  if (!bin) return null
  const job = async () => {
    try {
      const { stdout } = await execFileAsync(bin, ["scrape", url, "--browser"], {
        timeout: 60_000,
        maxBuffer: 8_000_000,
        windowsHide: true,
      })
      const payload = JSON.parse(stdout) as { title?: string; markdown?: string }
      const text = markdownToPlain(String(payload.markdown ?? ""))
      if (text.length < 300) return null
      return { text: text.slice(0, 20000), title: String(payload.title ?? "") }
    } catch {
      return null
    }
  }
  const run = renderQueue.then(job, job)
  renderQueue = run.catch(() => null)
  return run
}

/** 用本机 Chrome 无头渲染页面再取正文：对付直连 403、SPA 空壳这类站点。 */
async function renderWithChrome(url: string): Promise<{ text: string; title: string } | null> {
  const bin = findChrome()
  if (!bin) return null
  const dir = path.join(os.tmpdir(), `clio-chrome-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  const job = async () => {
    try {
      const { stdout } = await execFileAsync(
        bin,
        [
          "--headless=new",
          "--disable-gpu",
          "--no-sandbox",
          "--no-first-run",
          "--no-default-browser-check",
          `--user-data-dir=${dir}`,
          "--virtual-time-budget=9000",
          "--dump-dom",
          url,
        ],
        { timeout: 25000, maxBuffer: 8_000_000, windowsHide: true },
      )
      const text = htmlToText(stdout)
      if (text.length < 300) return null
      return { text: text.slice(0, 20000), title: htmlTitle(stdout, "") }
    } catch {
      return null
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
  const run = renderQueue.then(job, job)
  renderQueue = run.catch(() => null)
  return run
}


/** 一条搜索结果（抓正文之前）。 */
export interface SearchHit {
  title: string
  url: string
  snippet: string
  site: string
}

export interface PageContent {
  title: string
  text: string
  /** 命中付费墙 / 需要登录，只拿到摘要。 */
  paywalled: boolean
  reason: string
}

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

const cache = new Map<string, { at: number; value: unknown }>()
const CACHE_TTL = 10 * 60 * 1000
const CACHE_MAX = 200

function cacheGet<T>(key: string): T | undefined {
  const hit = cache.get(key)
  if (!hit) return undefined
  if (Date.now() - hit.at > CACHE_TTL) {
    cache.delete(key)
    return undefined
  }
  return hit.value as T
}

function cacheSet(key: string, value: unknown): void {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest) cache.delete(oldest)
  }
  cache.set(key, { at: Date.now(), value })
}

async function request(url: string, timeoutMs: number, maxBytes: number): Promise<{ status: number; text: string; contentType: string } | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "user-agent": UA,
        accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
        "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
      },
    })
    const contentType = response.headers.get("content-type") ?? ""
    if (!response.ok) return { status: response.status, text: "", contentType }
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.byteLength > maxBytes) return null
    return { status: response.status, text: buffer.toString("utf8"), contentType }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&amp;/g, "&")
}

function stripTags(value: string): string {
  return decodeEntities(value.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim()
}

/** 必应的外链会包一层 ck/a?u=a1<base64url>，还原成真实地址。 */
function unwrapBing(href: string): string {
  if (!/bing\.com\/ck\/a/i.test(href)) return href
  try {
    const url = new URL(href, "https://cn.bing.com")
    const raw = url.searchParams.get("u") ?? ""
    const base = raw.startsWith("a1") ? raw.slice(2) : raw
    const decoded = Buffer.from(base.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")
    return /^https?:\/\//i.test(decoded) ? decoded : href
  } catch {
    return href
  }
}

export function siteOf(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "")
  } catch {
    return ""
  }
}

/** 去重用的地址规范：去掉 utm / ref 之类追踪参数和尾斜杠。 */
export function normalizeUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl)
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|ref$|spm$|from$|share_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key)
    }
    url.hash = ""
    const query = url.searchParams.toString()
    return `${url.protocol}//${url.host.replace(/^www\./, "")}${url.pathname.replace(/\/+$/, "")}${query ? `?${query}` : ""}`
  } catch {
    return rawUrl
  }
}

/**
 * 必应网页搜索。中文、英文各发一次由调用方决定；
 * 走 cn.bing.com（国内可直连），英文市场参数用来把英文内容顶上来。
 */
export async function bingSearch(query: string, options: { lang?: "zh" | "en"; count?: number; page?: number } = {}): Promise<SearchHit[]> {
  const lang = options.lang ?? "zh"
  const key = `bing:${lang}:${options.page ?? 1}:${query}`
  const cached = cacheGet<SearchHit[]>(key)
  if (cached) return cached
  const params = new URLSearchParams({ q: query, count: String(options.count ?? 16) })
  if (lang === "en") {
    params.set("setlang", "en")
    params.set("mkt", "en-US")
    params.set("ensearch", "1")
  } else {
    params.set("setlang", "zh-Hans")
  }
  if (options.page && options.page > 1) params.set("first", String((options.page - 1) * 10 + 1))
  const html = (await request(`https://cn.bing.com/search?${params}`, 12000, 1_500_000))?.text ?? ""
  if (!html) return []
  const hits: SearchHit[] = []
  const blocks = html.split('<li class="b_algo"').slice(1)
  for (const block of blocks) {
    const end = block.indexOf("</li>")
    const chunk = end > 0 ? block.slice(0, end) : block
    const link = chunk.match(/<h2[^>]*>\s*<a[^>]*href="([^"]+)"/i) ?? chunk.match(/<a[^>]*href="(https?:\/\/[^"]+)"/i)
    if (!link) continue
    const url = unwrapBing(decodeEntities(link[1]))
    if (!/^https?:\/\//i.test(url) || /bing\.com|microsoft\.com\/\?/i.test(siteOf(url))) continue
    const titleMatch = chunk.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i)
    const title = titleMatch ? stripTags(titleMatch[1]) : ""
    const para = chunk.match(/<p[^>]*>([\s\S]*?)<\/p>/i)
    const snippet = para ? stripTags(para[1]) : ""
    if (!title || !url) continue
    hits.push({ title: title.slice(0, 200), url, snippet: snippet.slice(0, 400), site: siteOf(url) })
  }
  cacheSet(key, hits)
  return hits
}

/** 从 OpenAlex 取学术文献：标题、DOI 链接、摘要（倒排索引还原）。免 key。 */
export async function openAlexSearch(query: string, count = 8): Promise<SearchHit[]> {
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${count}&select=id,title,doi,publication_year,abstract_inverted_index,primary_location,type`
  const res = await request(url, 12000, 3_000_000)
  if (!res || res.status !== 200) return []
  let parsed: { results?: unknown[] }
  try {
    parsed = JSON.parse(res.text) as { results?: unknown[] }
  } catch {
    return []
  }
  const hits: SearchHit[] = []
  for (const entry of Array.isArray(parsed.results) ? parsed.results : []) {
    if (!entry || typeof entry !== "object") continue
    const work = entry as {
      id?: string
      title?: string
      doi?: string | null
      publication_year?: number | null
      abstract_inverted_index?: Record<string, number[]> | null
      primary_location?: { landing_page_url?: string | null } | null
      type?: string
    }
    const title = (work.title ?? "").trim()
    const link = work.doi ?? work.primary_location?.landing_page_url ?? work.id ?? ""
    if (!title || !/^https?:\/\//i.test(link)) continue
    const abstract = reconstructAbstract(work.abstract_inverted_index)
    const year = work.publication_year ? `${work.publication_year} · ` : ""
    hits.push({
      title,
      url: link,
      snippet: `${year}${abstract}`.slice(0, 400),
      site: siteOf(link) || "openalex.org",
    })
  }
  return hits
}

function reconstructAbstract(index: Record<string, number[]> | null | undefined): string {
  if (!index) return ""
  const slots: string[] = []
  for (const [word, positions] of Object.entries(index)) {
    for (const position of Array.isArray(positions) ? positions : []) slots[position] = word
  }
  return slots.filter(Boolean).join(" ").slice(0, 600)
}

const PAYWALL_HINTS = /登录后|请先登录|订阅才能|付费阅读|试读|开通会员|sign in to continue|subscribe to (read|continue)|become a (member|subscriber)|paywall|此内容需要|会员专享/i

/**
 * 抓网页正文。直连失败再走 Jina Reader（免 key），都不行就退回摘要，
 * 并标记付费/需登录，让作者自己去买或登录看——不绕过付费墙。
 */
export async function fetchPage(
  rawUrl: string,
  signal?: AbortSignal,
  opts?: { skipDirect?: boolean; skipJina?: boolean },
): Promise<PageContent> {
  const key = `page:${rawUrl}`
  const cached = cacheGet<PageContent>(key)
  if (cached) return cached
  const empty: PageContent = { title: "", text: "", paywalled: false, reason: "" }
  const direct = opts?.skipDirect ? null : await request(rawUrl, 12000, 2_000_000)
  if (signal?.aborted) return empty
  if (direct && direct.status >= 200 && direct.status < 300 && /text\/html|text\/plain|application\/xhtml/i.test(direct.contentType)) {
    const text = htmlToText(direct.text)
    const title = htmlTitle(direct.text, "")
    if (text.length >= 300) {
      const paywalled = PAYWALL_HINTS.test(text.slice(0, 4000))
      const result: PageContent = { title, text: text.slice(0, 20000), paywalled, reason: paywalled ? "页面要求登录或订阅，只取到公开部分" : "" }
      cacheSet(key, result)
      return result
    }
  }
  if (/^https?:\/\//i.test(rawUrl) && !signal?.aborted) {
    const rendered = (await fetchWithWebReaper(rawUrl)) ?? (await renderWithChrome(rawUrl));
    if (rendered) {
      const paywalled = PAYWALL_HINTS.test(rendered.text.slice(0, 4000));
      const result: PageContent = { title: rendered.title, text: rendered.text, paywalled, reason: paywalled ? "页面要求登录或订阅，只取到公开部分" : "" };
      cacheSet(key, result);
      return result;
    }
  }
  if (/^https?:\/\//i.test(rawUrl) && !opts?.skipJina) {
    const jina = await request(`https://r.jina.ai/${rawUrl}`, 15000, 1_500_000)
    if (jina && jina.status >= 200 && jina.status < 300) {
      const text = jina.text.trim()
      const body = text.replace(/^Title:[^\n]*\n+/, "").replace(/^URL Source:[^\n]*\n+/m, "").slice(0, 20000)
      if (body.length >= 300) {
        const paywalled = PAYWALL_HINTS.test(body.slice(0, 3000))
        const result: PageContent = { title: "", text: body, paywalled, reason: paywalled ? "页面要求登录或订阅，只取到公开部分" : "" }
        cacheSet(key, result)
        return result
      }
    }
  }
  const status = direct?.status ?? 0
  // 403 多半是反爬而不是付费墙；只有读到付费提示才标记，避免把拦截当成「要付费」。
  const reason = status === 401 ? "需要登录，只取到摘要" : status === 403 ? "站点拦截了抓取，只取到摘要" : result0(direct)
  const result: PageContent = { title: "", text: "", paywalled: status === 402, reason }
  return result
}

function result0(direct: { status: number } | null): string {
  return direct && direct.status ? `抓取失败（HTTP ${direct.status}），只取到摘要` : "抓取超时，只取到摘要"
}
