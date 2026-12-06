import { uid } from "@/lib/ui/cn"
import type { MindMap, MindMapEdge, MindMapNode, MindMapNodeInput, MindOutlineItem } from "../mind-map"
import * as repo from "../repo"
import { all, get, nowIso, run, tx, type Row } from "./index"

function nodeFromRow(row: Row): MindMapNode {
  return {
    id: String(row.id),
    mapId: String(row.map_id),
    parentId: row.parent_id == null ? null : String(row.parent_id),
    title: String(row.title),
    note: String(row.note),
    kind: String(row.kind) || "idea",
    chapterId: row.chapter_id == null ? null : String(row.chapter_id),
    x: Number(row.x),
    y: Number(row.y),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}

function edgeFromRow(row: Row): MindMapEdge {
  return {
    id: String(row.id),
    mapId: String(row.map_id),
    fromNode: String(row.from_node),
    toNode: String(row.to_node),
    label: String(row.label),
    createdAt: String(row.created_at),
  }
}

/** 取作品的脑图；没有就建一张，根节点是作品名。 */
export function ensureMindMap(novelId: string): { id: string; novelId: string; title: string } {
  const existing = get<{ id: string; title: string }>(
    "SELECT id, title FROM mind_maps WHERE novel_id = ? ORDER BY created_at ASC LIMIT 1",
    [novelId],
  )
  if (existing) return { id: existing.id, novelId, title: existing.title }
  const novel = repo.getNovel(novelId)
  if (!novel) throw new Error("作品不存在")
  const id = uid("map")
  const stamp = nowIso()
  const title = novel.title || "脑图"
  tx(() => {
    run("INSERT INTO mind_maps (id, novel_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", [
      id,
      novelId,
      title,
      stamp,
      stamp,
    ])
    run(
      "INSERT INTO mind_nodes (id, map_id, parent_id, title, note, kind, chapter_id, x, y, created_at, updated_at) VALUES (?, ?, NULL, ?, '', 'idea', NULL, 0, 0, ?, ?)",
      [uid("node"), id, title, stamp, stamp],
    )
  })
  return { id, novelId, title }
}

export function getMindMap(novelId: string): MindMap {
  const map = ensureMindMap(novelId)
  return {
    id: map.id,
    novelId,
    title: map.title,
    nodes: all("SELECT * FROM mind_nodes WHERE map_id = ? ORDER BY created_at ASC", [map.id]).map(nodeFromRow),
    edges: all("SELECT * FROM mind_edges WHERE map_id = ? ORDER BY created_at ASC", [map.id]).map(edgeFromRow),
  }
}

function belongsToMap(mapId: string, nodeId: string): boolean {
  return Boolean(get("SELECT 1 FROM mind_nodes WHERE id = ? AND map_id = ?", [nodeId, mapId]))
}

export function createMindNode(novelId: string, input: MindMapNodeInput): MindMapNode {
  const map = ensureMindMap(novelId)
  const parentId = input.parentId ?? null
  if (parentId && !belongsToMap(map.id, parentId)) throw new Error("父节点不存在")
  let x = input.x
  let y = input.y
  if (x === undefined || y === undefined) {
    const siblings = all("SELECT x, y FROM mind_nodes WHERE map_id = ? AND parent_id IS ?", [map.id, parentId])
    const base = parentId
      ? (get<{ x: number; y: number }>("SELECT x, y FROM mind_nodes WHERE id = ?", [parentId]) ?? { x: 0, y: 0 })
      : { x: 0, y: 0 }
    x = x ?? Number(base.x) + 220
    y = y ?? Number(base.y) + siblings.length * 84
  }
  const id = uid("node")
  const stamp = nowIso()
  run(
    "INSERT INTO mind_nodes (id, map_id, parent_id, title, note, kind, chapter_id, x, y, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [
      id,
      map.id,
      parentId,
      (input.title ?? "").trim() || "新节点",
      input.note ?? "",
      input.kind ?? "idea",
      input.chapterId ?? null,
      Math.round(x),
      Math.round(y),
      stamp,
      stamp,
    ],
  )
  const created = get("SELECT * FROM mind_nodes WHERE id = ?", [id])
  if (!created) throw new Error("节点创建失败")
  return nodeFromRow(created)
}

export function updateMindNode(novelId: string, nodeId: string, data: MindMapNodeInput): MindMapNode {
  const map = ensureMindMap(novelId)
  if (!belongsToMap(map.id, nodeId)) throw new Error("节点不存在")
  if (data.parentId && data.parentId === nodeId) throw new Error("节点不能挂在自己下面")
  if (data.parentId && !belongsToMap(map.id, data.parentId)) throw new Error("父节点不存在")
  const sets: string[] = []
  const params: unknown[] = []
  const put = (column: string, value: unknown) => {
    sets.push(`${column} = ?`)
    params.push(value)
  }
  if (data.parentId !== undefined) put("parent_id", data.parentId)
  if (data.title !== undefined) put("title", data.title.trim() || "新节点")
  if (data.note !== undefined) put("note", data.note)
  if (data.kind !== undefined) put("kind", data.kind)
  if (data.chapterId !== undefined) put("chapter_id", data.chapterId)
  if (data.x !== undefined) put("x", Math.round(data.x))
  if (data.y !== undefined) put("y", Math.round(data.y))
  if (sets.length > 0) {
    put("updated_at", nowIso())
    params.push(nodeId)
    run(`UPDATE mind_nodes SET ${sets.join(", ")} WHERE id = ?`, params)
  }
  const next = get("SELECT * FROM mind_nodes WHERE id = ?", [nodeId])
  if (!next) throw new Error("节点不存在")
  return nodeFromRow(next)
}

export function deleteMindNode(novelId: string, nodeId: string): void {
  const map = ensureMindMap(novelId)
  if (!belongsToMap(map.id, nodeId)) return
  tx(() => {
    const doomed = [nodeId]
    for (let i = 0; i < doomed.length; i += 1) {
      const children = all<{ id: string }>("SELECT id FROM mind_nodes WHERE map_id = ? AND parent_id = ?", [map.id, doomed[i]])
      for (const child of children) {
        if (!doomed.includes(child.id)) doomed.push(child.id)
      }
    }
    for (const id of doomed) {
      run("DELETE FROM mind_nodes WHERE id = ?", [id])
      run("DELETE FROM mind_edges WHERE map_id = ? AND (from_node = ? OR to_node = ?)", [map.id, id, id])
    }
  })
}

export function createMindEdge(novelId: string, fromNode: string, toNode: string, label = ""): MindMapEdge {
  const map = ensureMindMap(novelId)
  if (fromNode === toNode) throw new Error("连线两端不能是同一个节点")
  for (const nodeId of [fromNode, toNode]) {
    if (!belongsToMap(map.id, nodeId)) throw new Error("节点不存在")
  }
  if (get("SELECT 1 FROM mind_edges WHERE map_id = ? AND from_node = ? AND to_node = ?", [map.id, fromNode, toNode])) {
    throw new Error("这条连线已经存在")
  }
  const id = uid("edge")
  run("INSERT INTO mind_edges (id, map_id, from_node, to_node, label, created_at) VALUES (?, ?, ?, ?, ?, ?)", [
    id,
    map.id,
    fromNode,
    toNode,
    label,
    nowIso(),
  ])
  const created = get("SELECT * FROM mind_edges WHERE id = ?", [id])
  if (!created) throw new Error("连线创建失败")
  return edgeFromRow(created)
}

export function deleteMindEdge(novelId: string, edgeId: string): void {
  const map = ensureMindMap(novelId)
  run("DELETE FROM mind_edges WHERE id = ? AND map_id = ?", [edgeId, map.id])
}

/** 把缩进/标题式大纲解析成带深度的条目 */
export function parseOutlineText(text: string): MindOutlineItem[] {
  const out: MindOutlineItem[] = []
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue
    const indent = (raw.match(/^[\t ]*/)?.[0] ?? "").replace(/\t/g, "  ").length
    let line = raw.trim()
    let depth = Math.floor(indent / 2)
    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    if (heading) {
      depth = heading[1].length - 1
      line = heading[2].trim()
    } else {
      line = line.replace(/^([-*+]|\d+[.、)])\s+/, "").trim()
    }
    line = line.replace(/^\*\*(.+)\*\*$/, "$1").trim()
    if (!line) continue
    out.push({ title: line.slice(0, 120), depth: Math.max(0, Math.min(depth, 5)) })
  }
  return out
}

/** 用大纲整体替换脑图节点（保留图本身） */
export function replaceMindMapFromOutline(novelId: string, outline: MindOutlineItem[]): MindMap {
  const map = ensureMindMap(novelId)
  const novel = repo.getNovel(novelId)
  const rootTitle = novel?.title || "全书"
  tx(() => {
    run("DELETE FROM mind_edges WHERE map_id = ?", [map.id])
    run("DELETE FROM mind_nodes WHERE map_id = ?", [map.id])
    const rootId = uid("node")
    const stamp = nowIso()
    run(
      "INSERT INTO mind_nodes (id, map_id, parent_id, title, note, kind, chapter_id, x, y, created_at, updated_at) VALUES (?, ?, NULL, ?, '', 'idea', NULL, 0, 0, ?, ?)",
      [rootId, map.id, rootTitle, stamp, stamp],
    )
    const stack: { id: string; depth: number }[] = [{ id: rootId, depth: -1 }]
    const counters = new Map<number, number>()
    for (const item of outline) {
      while (stack.length > 1 && stack[stack.length - 1].depth >= item.depth) stack.pop()
      const parent = stack[stack.length - 1] ?? { id: rootId, depth: -1 }
      const row = (counters.get(item.depth) ?? 0) + 1
      counters.set(item.depth, row)
      const id = uid("node")
      run(
        "INSERT INTO mind_nodes (id, map_id, parent_id, title, note, kind, chapter_id, x, y, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          id,
          map.id,
          parent.id,
          item.title,
          item.note ?? "",
          item.kind ?? "idea",
          item.chapterId ?? null,
          (item.depth + 1) * 240,
          row * 76,
          stamp,
          stamp,
        ],
      )
      stack.push({ id, depth: item.depth })
    }
  })
  return getMindMap(novelId)
}
