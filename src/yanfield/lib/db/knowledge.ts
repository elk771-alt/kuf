import { all, get, nowIso, parseJson, run, toJson, type Row } from "@/lib/db";
import { uid } from "@/lib/ui/cn";
import type { KnowledgeEntry } from "@/lib/knowledge";

export type { KnowledgeEntry } from "@/lib/knowledge";

function fromRow(row: Row): KnowledgeEntry {
  return {
    id: String(row.id),
    title: String(row.title ?? ""),
    body: String(row.body ?? ""),
    tags: parseJson<string[]>(row.tags, []),
    source: String(row.source ?? ""),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listKnowledge(query = ""): KnowledgeEntry[] {
  const q = query.trim();
  if (!q) return all<Row>("SELECT * FROM knowledge_entries ORDER BY updated_at DESC").map(fromRow);
  const like = `%${q.replace(/[%_]/g, (match) => `\\${match}`)}%`;
  return all<Row>(
    "SELECT * FROM knowledge_entries WHERE title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\' ORDER BY updated_at DESC",
    [like, like, like],
  ).map(fromRow);
}

export function getKnowledge(id: string): KnowledgeEntry | null {
  const row = get<Row>("SELECT * FROM knowledge_entries WHERE id = ?", [id]);
  return row ? fromRow(row) : null;
}

export function createKnowledge(input: { title: string; body?: string; tags?: string[]; source?: string }): KnowledgeEntry {
  const now = nowIso();
  const id = uid("kn");
  run(
    "INSERT INTO knowledge_entries (id, title, body, tags, source, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
    [id, input.title.trim(), input.body?.trim() ?? "", toJson(input.tags ?? []), input.source?.trim() ?? "", now, now],
  );
  return getKnowledge(id)!;
}

export function updateKnowledge(
  id: string,
  patch: Partial<Pick<KnowledgeEntry, "title" | "body" | "tags" | "source">>,
): KnowledgeEntry | null {
  const fields: string[] = [];
  const values: unknown[] = [];
  if (typeof patch.title === "string") { fields.push("title = ?"); values.push(patch.title.trim()); }
  if (typeof patch.body === "string") { fields.push("body = ?"); values.push(patch.body.trim()); }
  if (Array.isArray(patch.tags)) { fields.push("tags = ?"); values.push(toJson(patch.tags)); }
  if (typeof patch.source === "string") { fields.push("source = ?"); values.push(patch.source.trim()); }
  if (fields.length === 0) return getKnowledge(id);
  fields.push("updated_at = ?");
  values.push(nowIso());
  values.push(id);
  run(`UPDATE knowledge_entries SET ${fields.join(", ")} WHERE id = ?`, values);
  return getKnowledge(id);
}

export function deleteKnowledge(id: string): void {
  run("DELETE FROM knowledge_entries WHERE id = ?", [id]);
}

export function knowledgeByIds(ids: string[]): KnowledgeEntry[] {
  if (ids.length === 0) return [];
  const unique = [...new Set(ids)].slice(0, 20);
  const placeholders = unique.map(() => "?").join(",");
  return all<Row>(`SELECT * FROM knowledge_entries WHERE id IN (${placeholders})`, unique).map(fromRow);
}
