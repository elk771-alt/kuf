import { countWords, stripHtml, uid } from "../ui/cn";
import { all, get, nowIso, run } from "./index";
import { createNode, ensureStructureNodes, getGraph } from "./graph";

/** 素材文档：画布节点与素材池都指向同一条记录，正文是唯一源。 */
export interface Material {
  id: string;
  novelId: string;
  title: string;
  content: string;
  summary: string;
  tags: string;
  color: string;
  wordCount: number;
  /** 来源网页链接；手工素材为空。 */
  sourceUrl: string;
  createdAt: string;
  updatedAt: string;
}

interface MaterialRow {
  id: string;
  novel_id: string;
  title: string;
  content: string;
  summary: string;
  tags: string;
  color: string;
  word_count: number;
  source_url: string;
  created_at: string;
  updated_at: string;
}

function mapMaterial(row: MaterialRow): Material {
  return {
    id: row.id,
    novelId: row.novel_id,
    title: row.title,
    content: row.content,
    summary: row.summary,
    tags: row.tags,
    color: row.color,
    wordCount: row.word_count,
    sourceUrl: row.source_url,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function previewOf(html: string): string {
  return stripHtml(html).replace(/\s+/g, " ").trim().slice(0, 160);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function textToMaterialHtml(text: string): string {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return "";
  return trimmed
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

export function listMaterials(novelId: string): Material[] {
  return all<MaterialRow>(
    "SELECT * FROM materials WHERE novel_id = ? ORDER BY updated_at DESC, created_at DESC",
    [novelId],
  ).map(mapMaterial);
}

export function getMaterial(id: string): Material | null {
  const row = get<MaterialRow>("SELECT * FROM materials WHERE id = ?", [id]);
  return row ? mapMaterial(row) : null;
}

export interface CreateMaterialInput {
  id?: string;
  title?: string;
  content?: string;
  summary?: string;
  tags?: string;
  color?: string;
  sourceUrl?: string;
}

export function createMaterial(novelId: string, input: CreateMaterialInput = {}): Material {
  const at = nowIso();
  const id = input.id ?? uid("mat");
  const content = input.content ?? "";
  run(
    `INSERT INTO materials (id, novel_id, title, content, summary, tags, color, word_count, source_url, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      novelId,
      input.title ?? "",
      content,
      input.summary ?? previewOf(content),
      input.tags ?? "[]",
      input.color ?? "",
      countWords(content),
      input.sourceUrl ?? "",
      at,
      at,
    ],
  );
  return getMaterial(id) as Material;
}

/**
 * 新建素材并在素材场放一个对应节点。素材池与画布一一对应，避免「素材池有、画布没有」。
 */
export function createMaterialWithNode(novelId: string, input: CreateMaterialInput = {}, at: { x?: number; y?: number } = {}): Material {
  const material = createMaterial(novelId, input);
  const graph = getGraph(novelId);
  const pool = graph.nodes.filter((node) => node.kind === "fragment" || node.kind === "note");
  const index = pool.length;
  createNode(novelId, {
    kind: "fragment",
    title: material.title,
    body: stripHtml(material.content).slice(0, 500),
    refKind: "material",
    refId: material.id,
    x: Number.isFinite(at.x) ? Number(at.x) : 80 + (index % 5) * 240,
    y: Number.isFinite(at.y) ? Number(at.y) : 120 + Math.floor(index / 5) * 180,
    source: "materials",
  });
  return material;
}

export interface UpdateMaterialInput {
  title?: string;
  content?: string;
  summary?: string;
  tags?: string;
  color?: string;
}

/** 素材正文更新后同步画布节点的标题与摘录，保证画布/素材池看到同一份内容。 */
export function updateMaterial(id: string, input: UpdateMaterialInput): Material | null {
  const current = getMaterial(id);
  if (!current) return null;
  const at = nowIso();
  const content = input.content ?? current.content;
  const title = input.title ?? current.title;
  const summary = input.summary ?? previewOf(content);
  run(
    `UPDATE materials SET title = ?, content = ?, summary = ?, tags = ?, color = ?, word_count = ?, updated_at = ? WHERE id = ?`,
    [
      title,
      content,
      summary,
      input.tags ?? current.tags,
      input.color ?? current.color,
      countWords(content),
      at,
      id,
    ],
  );
  run(
    `UPDATE mind_nodes SET title = ?, note = ?, updated_at = ? WHERE ref_kind = 'material' AND ref_id = ?`,
    [title, stripHtml(content).slice(0, 500), at, id],
  );
  return getMaterial(id);
}

export function deleteMaterial(id: string): void {
  run("DELETE FROM mind_nodes WHERE ref_kind = 'material' AND ref_id = ?", [id]);
  run("DELETE FROM materials WHERE id = ?", [id]);
}

const MATERIAL_SECTION = /<section\b[^>]*data-material-id="([^"]+)"[^>]*>[\s\S]*?<\/section>/g;

/** 章节读取时用素材最新正文替换联动块内容，保证各处看到同一篇素材。 */
export function hydrateChapterMaterials(html: string): string {
  if (!html.includes("data-material-id")) return html;
  return html.replace(MATERIAL_SECTION, (_whole, id: string) => {
    const material = getMaterial(id);
    if (!material) return _whole;
    return `<section data-material-id="${material.id}" data-material-title="${escapeHtml(material.title)}">${material.content}</section>`;
  });
}

/** 章节保存时按正文里素材块的先后，重连「素材链 → 本章」；未写进正文的素材仍保留原连线。 */
export function syncChapterMaterialEdges(chapterId: string, html: string): void {
  const owner = get<{ novel_id: string }>("SELECT novel_id FROM chapters WHERE id = ?", [chapterId]);
  // 章节画布节点是按需物化的；保存正文前先确保它已经存在，否则连线无处可挂。
  if (owner) ensureStructureNodes(owner.novel_id);
  const chapter = get<{ id: string; map_id: string }>(
    "SELECT id, map_id FROM mind_nodes WHERE ref_kind = 'chapter' AND ref_id = ? LIMIT 1",
    [chapterId],
  );
  if (!chapter) return;
  const htmlIds = [...html.matchAll(MATERIAL_SECTION)].map((match) => match[1]);
  const uniqueIds = [...new Set(htmlIds)];
  const materialNodes = uniqueIds.length > 0
    ? all<{ id: string; ref_id: string }>(
        `SELECT id, ref_id FROM mind_nodes WHERE ref_kind = 'material' AND ref_id IN (${uniqueIds.map(() => "?").join(",")})`,
        uniqueIds,
      )
    : [];
  const nodeByMaterial = new Map(materialNodes.map((node) => [node.ref_id, node.id]));
  const ordered = uniqueIds.map((id) => nodeByMaterial.get(id)).filter((id): id is string => Boolean(id));

  const allEdges = all<{ id: string; from_node: string; to_node: string }>(
    "SELECT id, from_node, to_node FROM mind_edges WHERE map_id = ? AND kind = 'order'",
    [chapter.map_id],
  );
  const incoming = new Map(allEdges.map((edge) => [edge.to_node, edge.from_node]));
  const component: string[] = [];
  const seen = new Set<string>([chapter.id]);
  let cursor = incoming.get(chapter.id);
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    component.push(cursor);
    cursor = incoming.get(cursor);
  }
  component.reverse();

  const touching = new Set<string>([chapter.id, ...component, ...ordered]);
  for (const edge of allEdges) {
    if (!touching.has(edge.from_node) || !touching.has(edge.to_node)) continue;
    run("DELETE FROM mind_edges WHERE id = ?", [edge.id]);
  }

  const chain = [...ordered, ...component.filter((id) => !ordered.includes(id))];
  const at = nowIso();
  chain.forEach((from, index) => {
    const to = index + 1 < chain.length ? chain[index + 1] : chapter.id;
    run(
      "INSERT INTO mind_edges (id, map_id, from_node, to_node, label, created_at, kind) VALUES (?,?,?,?,?,?,?)",
      [uid("edge"), chapter.map_id, from, to, "", at, "order"],
    );
  });
}

/** 章节保存时把联动块内的正文回写到素材，章节自有文字保持不动。 */
export function syncChapterMaterials(html: string): void {
  if (!html.includes("data-material-id")) return;
  const matches = [...html.matchAll(MATERIAL_SECTION)];
  for (const match of matches) {
    const id = match[1];
    const inner = match[0].replace(/^<section\b[^>]*>/, "").replace(/<\/section>$/, "");
    const material = getMaterial(id);
    if (!material) continue;
    if (material.content === inner) continue;
    updateMaterial(id, { content: inner });
  }
}
