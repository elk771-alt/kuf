import { all, get, nowIso, run } from "./index"
import { uid } from "../ui/cn"
import { createMaterialWithNode, textToMaterialHtml, type Material } from "./materials"
import type { MaterialCategory, MaterialSearch, MaterialSearchDetail, MaterialSearchItem } from "../types"

/** 一次全网检索的记录。候选条目单独存，入库后 item.material_id 指回素材。 */
interface SearchRow {
  id: string
  novel_id: string
  query: string
  categories: string
  status: string
  summary: string
  created_at: string
  updated_at: string
}

interface ItemRow {
  id: string
  search_id: string
  novel_id: string
  title: string
  title_original: string
  url: string
  site: string
  snippet: string
  content: string
  published_at: string
  lang: string
  paywalled: number
  status: string
  material_id: string
  created_at: string
}

function mapSearch(row: SearchRow): MaterialSearch {
  return {
    id: row.id,
    novelId: row.novel_id,
    query: row.query,
    categories: parseCategories(row.categories),
    status: (row.status as MaterialSearch["status"]) || "running",
    summary: row.summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function mapItem(row: ItemRow): MaterialSearchItem {
  return {
    id: row.id,
    searchId: row.search_id,
    novelId: row.novel_id,
    title: row.title,
    titleOriginal: row.title_original,
    url: row.url,
    site: row.site,
    snippet: row.snippet,
    content: row.content,
    publishedAt: row.published_at,
    lang: row.lang,
    paywalled: row.paywalled === 1,
    status: (row.status as MaterialSearchItem["status"]) || "candidate",
    materialId: row.material_id,
    createdAt: row.created_at,
  }
}

function parseCategories(raw: string | undefined): MaterialCategory[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((value): value is MaterialCategory => typeof value === "string") : []
  } catch {
    return []
  }
}

export function createSearch(novelId: string, query: string, categories: MaterialCategory[] = []): MaterialSearch {
  const at = nowIso()
  const id = uid("msearch")
  run(
    `INSERT INTO material_searches (id, novel_id, query, categories, status, summary, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    [id, novelId, query, JSON.stringify(categories), "running", "", at, at],
  )
  return getSearchRow(id) as MaterialSearch
}

function getSearchRow(id: string): MaterialSearch | null {
  const row = get<SearchRow>("SELECT * FROM material_searches WHERE id = ?", [id])
  return row ? mapSearch(row) : null
}

export function updateSearch(id: string, patch: { status?: MaterialSearch["status"]; summary?: string }): void {
  const current = get<SearchRow>("SELECT * FROM material_searches WHERE id = ?", [id])
  if (!current) return
  run("UPDATE material_searches SET status = ?, summary = ?, updated_at = ? WHERE id = ?", [
    patch.status ?? current.status,
    patch.summary ?? current.summary,
    nowIso(),
    id,
  ])
}

export function listSearches(novelId: string, limit = 20): MaterialSearch[] {
  return all<SearchRow>(
    "SELECT * FROM material_searches WHERE novel_id = ? ORDER BY created_at DESC LIMIT ?",
    [novelId, Math.max(1, Math.min(100, limit))],
  ).map(mapSearch)
}

export function getSearch(id: string): MaterialSearchDetail | null {
  const row = get<SearchRow>("SELECT * FROM material_searches WHERE id = ?", [id])
  if (!row) return null
  return { ...mapSearch(row), items: listItems(id) }
}

export function listItems(searchId: string): MaterialSearchItem[] {
  return all<ItemRow>(
    "SELECT * FROM material_search_items WHERE search_id = ? ORDER BY created_at ASC, rowid ASC",
    [searchId],
  ).map(mapItem)
}

export interface NewSearchItem {
  searchId: string
  novelId: string
  title: string
  titleOriginal?: string
  url: string
  site?: string
  snippet?: string
  content?: string
  publishedAt?: string
  lang?: string
  paywalled?: boolean
}

export function addItem(input: NewSearchItem): MaterialSearchItem {
  const at = nowIso()
  const id = uid("mitem")
  run(
    `INSERT INTO material_search_items
       (id, search_id, novel_id, title, title_original, url, site, snippet, content, published_at, lang, paywalled, status, material_id, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      input.searchId,
      input.novelId,
      input.title,
      input.titleOriginal ?? input.title,
      input.url,
      input.site ?? "",
      input.snippet ?? "",
      input.content ?? "",
      input.publishedAt ?? "",
      input.lang ?? "",
      input.paywalled ? 1 : 0,
      "candidate",
      "",
      at,
    ],
  )
  return mapItem(get<ItemRow>("SELECT * FROM material_search_items WHERE id = ?", [id])!)
}

export function getItem(id: string): MaterialSearchItem | null {
  const row = get<ItemRow>("SELECT * FROM material_search_items WHERE id = ?", [id])
  return row ? mapItem(row) : null
}

/** 候选条目改名、补正文（抓取失败时作者可以自己贴一段）、丢弃。 */
export function updateItem(
  id: string,
  patch: { title?: string; snippet?: string; content?: string; status?: MaterialSearchItem["status"]; paywalled?: boolean },
): MaterialSearchItem | null {
  const current = get<ItemRow>("SELECT * FROM material_search_items WHERE id = ?", [id])
  if (!current) return null
  run(
    "UPDATE material_search_items SET title = ?, snippet = ?, content = ?, status = ?, paywalled = ? WHERE id = ?",
    [
      patch.title ?? current.title,
      patch.snippet ?? current.snippet,
      patch.content ?? current.content,
      patch.status ?? current.status,
      patch.paywalled === undefined ? current.paywalled : patch.paywalled ? 1 : 0,
      id,
    ],
  )
  return getItem(id)
}

export function linkItemMaterial(id: string, materialId: string): void {
  run("UPDATE material_search_items SET status = 'saved', material_id = ? WHERE id = ?", [materialId, id])
}

export interface SaveResult {
  saved: Material[]
  skipped: number
}

/**
 * 把候选条目写进素材池。
 * 已存入的跳过；没有正文的用摘要兜底，保证素材池里不是空文档。
 */
export function saveItems(searchId: string, itemIds: string[]): SaveResult {
  const items = listItems(searchId).filter((item) => itemIds.includes(item.id))
  const saved: Material[] = []
  let skipped = 0
  for (const item of items) {
    if (item.status === "saved" && item.materialId) {
      skipped += 1
      continue
    }
    const body = (item.content || item.snippet || "").trim()
    if (!body) {
      skipped += 1
      continue
    }
    const tags = item.site ? JSON.stringify([item.site]) : "[]"
    const material = createMaterialWithNode(item.novelId, {
      title: (item.title || item.url).slice(0, 120),
      content: textToMaterialHtml(body.slice(0, 60000)),
      summary: (item.snippet || body).replace(/\s+/g, " ").trim().slice(0, 160),
      tags,
      sourceUrl: item.url,
    })
    linkItemMaterial(item.id, material.id)
    saved.push(material)
  }
  return { saved, skipped }
}

export function deleteSearch(id: string): void {
  run("DELETE FROM material_search_items WHERE search_id = ?", [id])
  run("DELETE FROM material_searches WHERE id = ?", [id])
}
