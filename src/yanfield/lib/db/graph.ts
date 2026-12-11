import { ApiError } from "@/lib/api-utils";
import { uid } from "@/lib/ui/cn";
import { all, get, nowIso, parseJson, run, toJson, tx, type Row } from "./index";
import * as repo from "@/lib/repo";
import { ensureMindMap } from "./mind-map";
import { getTemplate } from "@/lib/templates";

/** 画布节点：素材、笔记、用户聚合组，以及章/卷容器和正文段落。 */
export type GraphNodeKind = "fragment" | "note" | "group" | "chapter" | "volume" | "block";
export type GraphEdgeKind = "order" | "relation";
export type GraphNodeStatus = "raw" | "used" | "archived";

export interface GraphNode {
  id: string;
  novelId: string;
  mapId: string;
  parentId: string | null;
  kind: GraphNodeKind;
  title: string;
  body: string;
  tags: string[];
  status: GraphNodeStatus;
  source: string;
  refKind: string;
  refId: string;
  chapterId: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  collapsed: boolean;
  color: string;
  orderIndex: number;
  createdAt: string;
  updatedAt: string;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind: GraphEdgeKind;
  label: string;
}

export interface GraphPayload {
  mapId: string;
  /** 这本书的文体模板：单元/分组叫法由它决定（章·卷 / 场·幕 / 镜头·段落） */
  template: { id: string; label: string; unitLabel: string; groupLabel: string };
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface GraphNodeInput {
  kind?: GraphNodeKind;
  title?: string;
  body?: string;
  tags?: string[];
  status?: GraphNodeStatus;
  source?: string;
  parentId?: string | null;
  chapterId?: string | null;
  refKind?: string;
  refId?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  color?: string;
  collapsed?: boolean;
}

export interface GraphNodePatch extends GraphNodeInput {
  /** 明确把父节点清空（PATCH 里 null 与“未提供”要区分） */
  clearParent?: boolean;
}

const KINDS: GraphNodeKind[] = ["fragment", "note", "group", "chapter", "volume", "block"];
const STATUSES: GraphNodeStatus[] = ["raw", "used", "archived"];

function asKind(value: unknown, fallback: GraphNodeKind): GraphNodeKind {
  return KINDS.includes(value as GraphNodeKind) ? (value as GraphNodeKind) : fallback;
}

function asStatus(value: unknown, fallback: GraphNodeStatus): GraphNodeStatus {
  return STATUSES.includes(value as GraphNodeStatus) ? (value as GraphNodeStatus) : fallback;
}

function toNode(row: Row): GraphNode {
  return {
    id: String(row.id),
    novelId: String(row.novel_id ?? ""),
    mapId: String(row.map_id),
    parentId: row.parent_id ? String(row.parent_id) : null,
    kind: asKind(row.kind, "note"),
    title: String(row.title ?? ""),
    body: String(row.note ?? ""),
    tags: parseJson<string[]>(String(row.tags ?? "[]"), []),
    status: asStatus(row.status, "raw"),
    source: String(row.source ?? ""),
    refKind: String(row.ref_kind ?? ""),
    refId: String(row.ref_id ?? ""),
    chapterId: row.chapter_id ? String(row.chapter_id) : null,
    x: Number(row.x ?? 0),
    y: Number(row.y ?? 0),
    w: Number(row.w ?? 0),
    h: Number(row.h ?? 0),
    collapsed: Boolean(row.collapsed),
    color: String(row.color ?? ""),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function toEdge(row: Row): GraphEdge {
  const kind: GraphEdgeKind = row.kind === "relation" || row.kind === "association" ? "relation" : "order";
  return {
    id: String(row.id),
    from: String(row.from_node),
    to: String(row.to_node),
    kind,
    label: String(row.label ?? ""),
  };
}

function mapIdOf(novelId: string): string {
  return ensureMindMap(novelId).id;
}

/**
 * 把卷/章的目录结构物化成画布节点：卷在左列、章节在其右，顺序与目录一致。
 * 幂等；目录里删掉的章/卷会从画布移除（连同它的连线）。
 */
export function ensureStructureNodes(novelId: string): void {
  const map = ensureMindMap(novelId);
  const volumes = repo.listVolumes(novelId).slice().sort((a, b) => a.orderIndex - b.orderIndex);
  const chapters = repo.listChapters(novelId, false);
  const existing = all<Row>(
    "SELECT id, kind, ref_id FROM mind_nodes WHERE map_id = ? AND kind IN ('volume','chapter')",
    [map.id],
  );
  const byRef = new Map(existing.map((row) => [`${row.kind}:${row.ref_id}`, String(row.id)]));
  const keep = new Set<string>();
  const now = nowIso();

  const upsert = (id: string, kind: "volume" | "chapter", refId: string, title: string, parentId: string | null, x: number, y: number, orderIndex: number) => {
    keep.add(id);
    const key = `${kind}:${refId}`;
    const found = byRef.get(key);
    if (found) {
      // 已有节点不再覆盖坐标：卷/章的画布位置由用户拖动或「自动排列」决定，目录顺序只影响 parent/order。
      run("UPDATE mind_nodes SET title = ?, parent_id = ?, order_index = ?, updated_at = ? WHERE id = ?", [
        title, parentId, orderIndex, now, found,
      ]);
      return;
    }
    run(
      `INSERT INTO mind_nodes (id, map_id, parent_id, title, note, kind, chapter_id, x, y, created_at, updated_at,
        ref_kind, ref_id, order_index, collapsed, color, tags, status, source, used_chapter_id, w, h)
       VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', '[]', 'raw', '', NULL, 220, 96)`,
      [id, map.id, parentId, title, kind, kind === "chapter" ? refId : null, x, y, now, now, kind, refId, orderIndex],
    );
  };

  volumes.forEach((volume, index) => {
    const volumeNodeId = `vol:${volume.id}`;
    upsert(volumeNodeId, "volume", volume.id, volume.title || "未命名卷", null, 0, index * 360, index);
    chapters
      .filter((chapter) => chapter.volumeId === volume.id)
      .sort((a, b) => a.orderIndex - b.orderIndex)
      .forEach((chapter, chapterIndex) => {
        upsert(`chap:${chapter.id}`, "chapter", chapter.id, chapter.title || "未命名章", volumeNodeId, 300, index * 360 + chapterIndex * 130, chapterIndex);
      });
  });

  chapters
    .filter((chapter) => !chapter.volumeId)
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .forEach((chapter, index) => {
      upsert(`chap:${chapter.id}`, "chapter", chapter.id, chapter.title || "未命名章", null, 300, volumes.length * 360 + index * 130, index);
    });

  for (const row of existing) {
    if (keep.has(String(row.id))) continue;
    run("DELETE FROM mind_edges WHERE from_node = ? OR to_node = ?", [row.id, row.id]);
    run("DELETE FROM mind_nodes WHERE id = ?", [row.id]);
  }
}

export function getGraph(novelId: string): GraphPayload {
  ensureStructureNodes(novelId);
  const map = ensureMindMap(novelId);
  const nodes = all<Row>(
    "SELECT n.*, m.novel_id FROM mind_nodes n JOIN mind_maps m ON m.id = n.map_id WHERE n.map_id = ? ORDER BY n.created_at ASC",
    [map.id],
  ).map(toNode);
  const edges = all<Row>("SELECT * FROM mind_edges WHERE map_id = ? ORDER BY created_at ASC", [map.id]).map(toEdge);
  const template = getTemplate(repo.getNovel(novelId)?.templateId);
  return { mapId: map.id, template: { id: template.id, label: template.label, unitLabel: template.unitLabel, groupLabel: template.groupLabel }, nodes, edges };
}

export function getNode(id: string): GraphNode | null {
  const row = get<Row>(
    "SELECT n.*, m.novel_id FROM mind_nodes n JOIN mind_maps m ON m.id = n.map_id WHERE n.id = ?",
    [id],
  );
  return row ? toNode(row) : null;
}

function cleanTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  return [...new Set(tags.map((tag) => String(tag).trim()).filter(Boolean))].slice(0, 20);
}

export function createNode(novelId: string, input: GraphNodeInput): GraphNode {
  const mapId = mapIdOf(novelId);
  const id = uid("nd");
  const stamp = nowIso();
  const kind = asKind(input.kind, "fragment");
  const title = String(input.title ?? "").trim() || (kind === "group" ? "新分组" : "新素材");
  run(
    `INSERT INTO mind_nodes (id, map_id, parent_id, title, note, kind, chapter_id, x, y, created_at, updated_at,
      ref_kind, ref_id, order_index, collapsed, color, tags, status, source, used_chapter_id, w, h)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id, mapId, input.parentId ?? null, title, String(input.body ?? ""), kind, input.chapterId ?? null,
      Number(input.x ?? 0), Number(input.y ?? 0), stamp, stamp,
      String(input.refKind ?? kind), String(input.refId ?? ""), 0, input.collapsed ? 1 : 0,
      String(input.color ?? ""), toJson(cleanTags(input.tags)), asStatus(input.status, "raw"),
      String(input.source ?? "canvas"), null, Number(input.w ?? 0), Number(input.h ?? 0),
    ],
  );
  return getNode(id)!;
}

export function updateNode(id: string, patch: GraphNodePatch): GraphNode {
  const existing = getNode(id);
  if (!existing) throw new ApiError("画布节点不存在", 404);
  const next = {
    title: patch.title === undefined ? existing.title : String(patch.title).slice(0, 200),
    body: patch.body === undefined ? existing.body : String(patch.body).slice(0, 20000),
    tags: patch.tags === undefined ? existing.tags : cleanTags(patch.tags),
    status: patch.status === undefined ? existing.status : asStatus(patch.status, existing.status),
    color: patch.color === undefined ? existing.color : String(patch.color).slice(0, 20),
    parentId: patch.clearParent ? null : patch.parentId === undefined ? existing.parentId : patch.parentId,
    chapterId: patch.chapterId === undefined ? existing.chapterId : patch.chapterId,
    x: patch.x === undefined ? existing.x : Number(patch.x),
    y: patch.y === undefined ? existing.y : Number(patch.y),
    w: patch.w === undefined ? existing.w : Number(patch.w),
    h: patch.h === undefined ? existing.h : Number(patch.h),
    collapsed: patch.collapsed === undefined ? existing.collapsed : Boolean(patch.collapsed),
  };
  run(
    `UPDATE mind_nodes SET title=?, note=?, tags=?, status=?, color=?, parent_id=?, chapter_id=?,
      x=?, y=?, w=?, h=?, collapsed=?, updated_at=? WHERE id=?`,
    [
      next.title, next.body, toJson(next.tags), next.status, next.color, next.parentId, next.chapterId,
      next.x, next.y, next.w, next.h, next.collapsed ? 1 : 0, nowIso(), id,
    ],
  );
  return getNode(id)!;
}

export function deleteNode(id: string): void {
  const node = getNode(id);
  if (!node) throw new ApiError("画布节点不存在", 404);
  tx(() => {
    run("UPDATE mind_nodes SET parent_id = ? WHERE parent_id = ?", [node.parentId, id]);
    run("DELETE FROM mind_edges WHERE from_node = ? OR to_node = ?", [id, id]);
    run("DELETE FROM mind_nodes WHERE id = ?", [id]);
  });
}

function wouldCycle(from: string, to: string): boolean {
  const rows = all<{ to_node: string }>(
    "SELECT to_node FROM mind_edges WHERE kind IN ('order','association') AND from_node = ?",
    [to],
  );
  const seen = new Set<string>();
  const stack = rows.map((row) => row.to_node);
  while (stack.length) {
    const current = stack.pop()!;
    if (current === from) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    const next = all<{ to_node: string }>(
      "SELECT to_node FROM mind_edges WHERE kind IN ('order','association') AND from_node = ?",
      [current],
    );
    for (const row of next) stack.push(row.to_node);
  }
  return false;
}

export function createEdge(novelId: string, input: { from: string; to: string; kind?: string; label?: string }): GraphEdge {
  const mapId = mapIdOf(novelId);
  const from = String(input.from);
  const to = String(input.to);
  if (!from || !to) throw new ApiError("连线的两端不能为空", 400);
  if (from === to) throw new ApiError("节点不能连到自己", 400);
  const kind: GraphEdgeKind = input.kind === "relation" ? "relation" : "order";
  const duplicate = get<Row>(
    "SELECT id FROM mind_edges WHERE map_id = ? AND from_node = ? AND to_node = ? AND kind = ?",
    [mapId, from, to, kind],
  );
  if (duplicate) throw new ApiError("这两个节点已经连过了", 409);
  if (kind === "order" && wouldCycle(from, to)) throw new ApiError("顺序连线不能绕回原节点", 400);
  const id = uid("eg");
  run(
    "INSERT INTO mind_edges (id, map_id, from_node, to_node, label, created_at, kind) VALUES (?,?,?,?,?,?,?)",
    [id, mapId, from, to, String(input.label ?? "").slice(0, 80), nowIso(), kind],
  );
  return toEdge(get<Row>("SELECT * FROM mind_edges WHERE id = ?", [id])!);
}

export function deleteEdge(id: string): void {
  const row = get<Row>("SELECT id FROM mind_edges WHERE id = ?", [id]);
  if (!row) throw new ApiError("连线不存在", 404);
  run("DELETE FROM mind_edges WHERE id = ?", [id]);
}
