import { addItem, createSearch, listItems, updateItem, updateSearch } from "../db/material-search"
import { runJsonTask } from "../ai/json-task"
import { clioLog } from "../log"
import { bingSearch, fetchPage, normalizeUrl, openAlexSearch, type SearchHit } from "./search"
import { QUERY_SYSTEM, SUMMARY_SYSTEM, TRANSLATE_SYSTEM, queryUser, summaryUser, translateUser } from "./prompts"
import type { MaterialCategory, MaterialSearchEvent, MaterialSearchItem } from "../types"

export interface MaterialSearchOptions {
  novelId: string
  query: string
  /** 想收多少条，默认 12。 */
  target?: number
  /** 只搜这些类目；留空按「文字 + 新闻 + 学术」。 */
  categories?: MaterialCategory[]
  signal?: AbortSignal
}

const FETCH_CONCURRENCY = 3
const FETCH_BUDGET_MS = 100_000

async function* mapPool<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): AsyncGenerator<R> {
  const iterator = items.entries()
  const running = new Map<number, Promise<{ index: number; value: R }>>()
  const start = (): void => {
    const next = iterator.next()
    if (next.done) return
    const [index, item] = next.value
    running.set(index, worker(item).then((value) => ({ index, value })))
  }
  for (let i = 0; i < limit; i += 1) start()
  while (running.size) {
    const settled = await Promise.race(running.values())
    running.delete(settled.index)
    yield settled.value
    start()
  }
}

export const ALL_CATEGORIES: MaterialCategory[] = ["article", "news", "academic", "video"]

/** 只认已知类目；一个都不给时按文字 + 新闻 + 学术。 */
export function normalizeCategories(raw: unknown): MaterialCategory[] {
  const list = Array.isArray(raw) ? raw.map(String) : []
  const picked = ALL_CATEGORIES.filter((value) => list.includes(value))
  return picked.length ? picked : ["article", "news", "academic"]
}

const VIDEO_HOSTS = /youtube\.com|youtu\.be|bilibili\.com|vimeo\.com|douyin\.com|ixigua\.com/i
const ACADEMIC_HOSTS = /arxiv\.org|doi\.org|openalex\.org|pubmed|ncbi\.nlm|springer|sciencedirect|nature\.com|science\.org|cnki|wanfang|researchgate|jstor|ieee\.org|acm\.org|cell\.com|plos\.org|biorxiv|medrxiv/i

/** 相关性用的关键词片段：英文按词，中文按二元字组，专有名词才能整体命中。 */
function relevanceTokens(texts: string[]): string[] {
  const tokens = new Set<string>()
  for (const text of texts) {
    const lower = text.toLowerCase()
    for (const word of lower.match(/[a-z][a-z0-9-]{2,}/g) ?? []) tokens.add(word)
    const cjk = lower.replace(/[^\u4e00-\u9fff]/g, "")
    for (let i = 0; i < cjk.length - 1; i += 1) tokens.add(cjk.slice(i, i + 2))
  }
  return [...tokens]
}

function relevanceScore(hit: SearchHit, tokens: string[]): number {
  if (!tokens.length) return 1
  const haystack = `${hit.title} ${hit.snippet}`.toLowerCase()
  return tokens.reduce((sum, token) => (haystack.includes(token) ? sum + 1 : sum), 0)
}

function cjkRatio(text: string): number {
  const chars = text.replace(/\s/g, "")
  if (!chars) return 0
  const cjk = chars.match(/[\u4e00-\u9fff]/g)?.length ?? 0
  return cjk / chars.length
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {}
}

/**
 * 一次完整检索：规划检索词 → 必应中英双语搜索 → 抓正文 → 译成中文 → 写总结。
 * 事件按到达顺序推送，客户端断开会中止网络请求。
 */
export async function* runMaterialSearch(options: MaterialSearchOptions): AsyncGenerator<MaterialSearchEvent> {
  const startedAt = Date.now()
  const target = Math.max(6, Math.min(24, options.target ?? 12))
  const signal = options.signal
  const search = createSearch(options.novelId, options.query)
  const seen = new Set<string>()
  const items = new Map<string, MaterialSearchItem>()
  const stopped = () => Boolean(signal?.aborted)

  try {
    const categories = normalizeCategories(options.categories)
    yield { type: "status", text: "正在拆解主题、准备中英文检索词…" }
    const plan = await runJsonTask({
      system: QUERY_SYSTEM,
      user: queryUser(options.query),
      maxTokens: 500,
      feature: "custom",
      novelId: options.novelId,
      temperature: 0.3,
      signal,
    }).catch((error: unknown) => {
      clioLog("warn", "material-search", `检索词规划失败：${error instanceof Error ? error.message : String(error)}`)
      return null
    })
    const planRecord = asRecord(plan)
    const zhQuery = options.query.trim()
    const enQuery = String(planRecord.en ?? "").trim()
    const variants = Array.isArray(planRecord.variants) ? planRecord.variants.map(String).map((q) => q.trim()).filter(Boolean).slice(0, 3) : []
    const enVariants = Array.isArray(planRecord.enVariants) ? planRecord.enVariants.map(String).map((q) => q.trim()).filter(Boolean).slice(0, 2) : []
    const kind = String(planRecord.kind ?? "").trim()
    if (kind) yield { type: "status", text: `主题判断为「${kind}」${enQuery ? `，英文检索词：${enQuery}` : ""}` }

    // 关键词加引号走短语匹配：搜「米原康正」时不会被拆成「米」「原」。
    const quoted = (text: string): string => `"${text.replace(/"/g, "")}"`
    const queries: { q: string; lang: "zh" | "en" }[] = []
    if (categories.includes("article")) {
      queries.push({ q: quoted(zhQuery), lang: "zh" })
      if (enQuery) queries.push({ q: quoted(enQuery), lang: "en" })
      for (const variant of variants) queries.push({ q: quoted(variant), lang: "zh" })
      for (const variant of enVariants) queries.push({ q: quoted(variant), lang: "en" })
    }
    if (categories.includes("news")) {
      queries.push({ q: `${quoted(zhQuery)} 新闻`, lang: "zh" })
      if (enQuery) queries.push({ q: `${quoted(enQuery)} news`, lang: "en" })
    }
    if (categories.includes("video")) {
      queries.push({ q: `${quoted(zhQuery)} site:bilibili.com`, lang: "zh" })
      if (enQuery) queries.push({ q: `${quoted(enQuery)} site:youtube.com`, lang: "en" })
    }

    const tokens = relevanceTokens([zhQuery, enQuery, ...variants, ...enVariants])
    const hitMap = new Map<string, SearchHit>()
    const scores = new Map<string, number>()
    const accept = (hit: SearchHit): number | null => {
      const key = normalizeUrl(hit.url)
      if (seen.has(key) || !/^https?:\/\//i.test(hit.url)) return null
      if (!categories.includes("video") && VIDEO_HOSTS.test(hit.url)) return null
      if (!categories.includes("academic") && ACADEMIC_HOSTS.test(hit.url)) return null
      const score = relevanceScore(hit, tokens)
      // 一条都命不中关键词的，多半是误匹配，直接丢掉（学术库也一视同仁）。
      if (score <= 0) return null
      return score
    }
    const collect = async (q: string, lang: "zh" | "en", page: number, source: "bing" | "openalex" = "bing"): Promise<void> => {
      const hits =
        source === "openalex"
          ? await openAlexSearch(q, Math.min(6, Math.max(3, Math.floor(target / 3))))
          : await bingSearch(q, { lang, count: 16, page })
      for (const hit of hits) {
        const key = normalizeUrl(hit.url)
        const score = accept(hit)
        if (score === null || seen.has(key)) continue
        seen.add(key)
        hitMap.set(key, hit)
        scores.set(key, score)
      }
    }
    for (const query of queries) {
      if (stopped()) break
      yield { type: "query", text: `${query.lang === "en" ? "英文" : "中文"}：${query.q}` }
      await collect(query.q, query.lang, 1)
    }
    if (categories.includes("academic") && !stopped()) {
      yield { type: "query", text: `学术：${(enQuery || zhQuery).slice(0, 60)}` }
      await collect(enQuery || zhQuery, "en", 1, "openalex")
    }
    // 第一轮不够就翻一页，凑够作者要的条数。
    if (hitMap.size < target) {
      for (const query of queries.slice(0, 2)) {
        if (stopped() || hitMap.size >= target) break
        await collect(query.q, query.lang, 2)
      }
    }
    // 精准短语搜到的太少时，再用不加引号的关键词补一轮，放宽但不跑偏。
    if (hitMap.size < target) {
      const loose: { q: string; lang: "zh" | "en" }[] = [{ q: zhQuery, lang: "zh" }]
      if (enQuery) loose.push({ q: enQuery, lang: "en" })
      for (const query of loose) {
        if (stopped() || hitMap.size >= target) break
        yield { type: "query", text: `${query.lang === "en" ? "英文" : "中文"}（补充）：${query.q}` }
        await collect(query.q, query.lang, 1)
      }
    }
    // 相关度高的排前面，别让误匹配挤掉真正想要的。
    const sorted = [...hitMap.values()]
      .map((hit) => ({ hit, score: scores.get(normalizeUrl(hit.url)) ?? 0 }))
      .sort((left, right) => right.score - left.score)
      .map((entry) => entry.hit)
    // 论文最多占四成，别让学术库把新闻和网页文章挤没。
    const academicCap = Math.max(2, Math.ceil(target * 0.4))
    let academicCount = 0
    const ranked = sorted.filter((hit) => {
      if (!ACADEMIC_HOSTS.test(hit.url)) return true
      if (academicCount >= academicCap) return false
      academicCount += 1
      return true
    })

    if (!hitMap.size) {
      updateSearch(search.id, { status: "done", summary: "这次没有搜到可用的网页，可以换个说法、或者只保留中文关键词再试一次。" })
      yield { type: "done", searchId: search.id, summary: "这次没有搜到可用的网页，可以换个说法、或者只保留中文关键词再试一次。" }
      return
    }

    // 候选先全部落库并推给界面，作者能马上看到标题和摘要。
    const pending: { item: MaterialSearchItem; url: string }[] = []
    for (const hit of ranked.slice(0, target)) {
      const item = addItem({
        searchId: search.id,
        novelId: options.novelId,
        title: hit.title,
        url: hit.url,
        site: hit.site,
        snippet: hit.snippet,
        lang: cjkRatio(`${hit.title}${hit.snippet}`) < 0.2 ? "en" : "zh",
      })
      items.set(item.id, item)
      pending.push({ item, url: hit.url })
      yield { type: "item", item }
    }

    const allItems = () => [...items.values()]
    yield { type: "status", text: `已在 ${new Set(allItems().map((item) => item.site)).size} 个站点找到 ${items.size} 条，正在抓正文…` }
    const remaining = pending.filter(() => Date.now() - startedAt < FETCH_BUDGET_MS)
    for await (const result of mapPool(remaining, FETCH_CONCURRENCY, async (entry) => {
      if (stopped()) return { id: entry.item.id, updated: null as MaterialSearchItem | null }
      const page = await fetchPage(entry.url, signal)
      if (!page.text) {
          const updated = updateItem(entry.item.id, { paywalled: page.paywalled })
        return { id: entry.item.id, updated }
      }
      const updated = updateItem(entry.item.id, { content: page.text, paywalled: page.paywalled })
      return { id: entry.item.id, updated }
    })) {
      if (result.updated) {
        const updated = result.updated
        items.set(updated.id, updated)
        yield { type: "item", item: updated }
      }
    }

    // 外语条目译成中文，方便作者直接判断要不要用。
    const foreign = allItems().filter((item) => item.lang === "en" || cjkRatio(`${item.title}${item.snippet}`) < 0.25).slice(0, 16)
    if (foreign.length && !stopped()) {
      yield { type: "status", text: `正在把 ${foreign.length} 条外语资料译成中文…` }
      const payload = foreign.map((item, index) => ({ i: index, title: item.title.slice(0, 160), snippet: (item.snippet || item.content.slice(0, 200)).slice(0, 220) }))
      const translated = await runJsonTask({
        system: TRANSLATE_SYSTEM,
        user: translateUser(payload),
        maxTokens: 1600,
        feature: "custom",
        novelId: options.novelId,
        temperature: 0.2,
        signal,
      }).catch(() => null)
      const list = asRecord(translated).items
      if (Array.isArray(list)) {
        for (const entry of list) {
          const rec = asRecord(entry)
          const index = Number(rec.i)
          const item = foreign[index]
          if (!item) continue
          const title = String(rec.title ?? "").trim()
          const summary = String(rec.summary ?? "").trim()
          if (!title && !summary) continue
          const updated = updateItem(item.id, {
            title: title ? title.slice(0, 120) : undefined,
            snippet: summary ? summary.slice(0, 300) : undefined,
          })
          if (updated) {
            items.set(updated.id, updated)
            yield { type: "item", item: updated }
          }
        }
      }
    }

    const summary = await runJsonTask({ system: SUMMARY_SYSTEM, user: summaryUser(options.query, allItems().map((item) => ({ title: item.title, site: item.site, paywalled: item.paywalled }))), maxTokens: 500, feature: "custom", novelId: options.novelId, temperature: 0.4, signal })
      .then((value) => String(value ?? "").trim())
      .catch(() => "")
    const finalSummary = summary || `这次找到 ${items.size} 条资料，挑有用的加入素材池，再回素材场整理。`
    updateSearch(search.id, { status: stopped() ? "stopped" : "done", summary: finalSummary })
    yield { type: "done", searchId: search.id, summary: finalSummary }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    clioLog("error", "material-search", message)
    updateSearch(search.id, { status: "error", summary: message })
    yield { type: "error", message }
  } finally {
    if (stopped()) updateSearch(search.id, { status: "stopped" })
  }
}

export function listSearchItems(searchId: string): MaterialSearchItem[] {
  return listItems(searchId)
}
