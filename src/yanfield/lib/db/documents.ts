import { ApiError } from "@/lib/api-utils";
import { blocksWithIds, newBlockId, toBlockRows } from "@/lib/blocks";
import type { Chapter, DocumentFile, DocumentListItem } from "@/lib/types";
import { countWords, stripHtml, uid } from "@/lib/ui/cn";
import {
  documentIdsInHtml,
  documentSectionBody,
  renderDocumentSection,
  replaceDocumentSections,
  withoutDocumentBlockIds,
} from "@/lib/document-html";
import { all, get, nowIso, run, tx } from "./index";
import { replaceChapterBlocks } from "./chapter-blocks";
import * as repo from "../repo";

interface DocumentRow {
  id: string;
  title: string;
  content: string;
  word_count: number;
  created_at: string;
  updated_at: string;
}

function countEmbeds(id: string): number {
  return get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM chapters WHERE instr(content, ?) > 0",
    [`data-document-id="${id}"`],
  )?.n ?? 0;
}

function mapDocument(row: DocumentRow): DocumentFile {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    wordCount: row.word_count,
    embedCount: countEmbeds(row.id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function previewOf(html: string): string {
  return stripHtml(html).replace(/\s+/g, " ").trim().slice(0, 160);
}

function nextStamp(previous: string): string {
  const at = nowIso();
  if (at > previous) return at;
  return new Date(Date.parse(previous) + 1).toISOString();
}

export function listDocuments(): DocumentListItem[] {
  return all<DocumentRow>("SELECT * FROM documents ORDER BY updated_at DESC, created_at DESC")
    .map(mapDocument)
    .map(({ content, ...document }) => ({ ...document, preview: previewOf(content) }));
}

export function getDocument(id: string): DocumentFile | null {
  const row = get<DocumentRow>("SELECT * FROM documents WHERE id = ?", [id]);
  return row ? mapDocument(row) : null;
}

export function createDocument(input: { title?: string; content?: string } = {}): DocumentFile {
  const at = nowIso();
  const id = uid("doc");
  const content = withoutDocumentBlockIds(input.content ?? "");
  run(
    "INSERT INTO documents (id, title, content, word_count, created_at, updated_at) VALUES (?,?,?,?,?,?)",
    [id, input.title?.trim() || "未命名文档", content, countWords(content), at, at],
  );
  return getDocument(id) as DocumentFile;
}

/** 章节读取时用文档最新正文替换联动块；章节自己的块 ID 不变。 */
export function hydrateChapterDocuments(html: string): string {
  if (!html.includes("data-document-id")) return html;
  let result = html;
  for (const id of documentIdsInHtml(html)) {
    const document = getDocument(id);
    if (document) result = replaceDocumentSections(result, document);
  }
  return result;
}

function updateChapterFromDocument(chapterId: string, html: string, source: Pick<Chapter, "novelId" | "orderIndex">): void {
  const updated = repo.updateChapter(chapterId, { content: html, wordCount: countWords(html) });
  replaceChapterBlocks(chapterId, toBlockRows(blocksWithIds(html).blocks), updated.updatedAt);
  repo.markArchiveStale(chapterId);
  repo.markArchivesStaleAfter(source.novelId, source.orderIndex);
}

export interface UpdateDocumentResult {
  document: DocumentFile;
  affectedChapterIds: string[];
  affectedNovelIds: string[];
}

/** 更新独立文档，并把正文和标题同步到所有已经嵌入它的章节。 */
export function updateDocument(
  id: string,
  input: { title?: string; content?: string; expectedUpdatedAt?: string },
): UpdateDocumentResult {
  return tx(() => {
    const current = getDocument(id);
    if (!current) throw new ApiError("文档不存在", 404);
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== current.updatedAt) {
      throw new ApiError("文档已有新修改，请刷新后再编辑。", 409);
    }
    const content = input.content === undefined ? current.content : withoutDocumentBlockIds(input.content);
    if (content.includes("data-document-id")) throw new ApiError("文档正文不能包含其他文档的联动块");
    const title = input.title === undefined ? current.title : input.title.trim() || "未命名文档";
    const updatedAt = nextStamp(current.updatedAt);
    run(
      "UPDATE documents SET title = ?, content = ?, word_count = ?, updated_at = ? WHERE id = ?",
      [title, content, countWords(content), updatedAt, id],
    );
    const document = getDocument(id) as DocumentFile;
    const affectedChapterIds: string[] = [];
    const affectedNovelIds = new Set<string>();
    const chapters = all<{ id: string }>(
      "SELECT id FROM chapters WHERE instr(content, ?) > 0",
      [`data-document-id="${id}"`],
    ).map((row) => repo.getChapter(row.id)).filter((chapter): chapter is Chapter => chapter !== null);
    for (const chapter of chapters) {
      const html = replaceDocumentSections(chapter.content, document);
      if (html === chapter.content) continue;
      updateChapterFromDocument(chapter.id, html, chapter);
      affectedChapterIds.push(chapter.id);
      affectedNovelIds.add(chapter.novelId);
    }
    return { document, affectedChapterIds, affectedNovelIds: [...affectedNovelIds] };
  });
}

export interface SyncDocumentsResult {
  html: string;
  changed: boolean;
  affectedChapterIds: string[];
  affectedNovelIds: string[];
}

/**
 * 章节保存时把联动块正文回写文档，再刷新本章和其他嵌入了同一篇文档的章节。
 * 调用方负责事务（章节保存本身已经在一个事务里）。
 */
export function syncChapterDocuments(html: string, sourceChapterId?: string): SyncDocumentsResult {
  if (!html.includes("data-document-id")) {
    return { html, changed: false, affectedChapterIds: [], affectedNovelIds: [] };
  }
  const sections = [...html.matchAll(/<section\b[^>]*data-document-id="([^"]+)"[^>]*>[\s\S]*?<\/section>/g)];
  const changedIds: string[] = [];
  for (const id of new Set(sections.map((match) => match[1]))) {
    const document = getDocument(id);
    if (!document) continue;
    const matches = sections.filter((match) => match[1] === id);
    const content = withoutDocumentBlockIds(documentSectionBody(matches[0][0])).trim();
    if (content === document.content) continue;
    const updatedAt = nextStamp(document.updatedAt);
    run(
      "UPDATE documents SET content = ?, word_count = ?, updated_at = ? WHERE id = ?",
      [content, countWords(content), updatedAt, id],
    );
    changedIds.push(id);
  }

  const canonical = hydrateChapterDocuments(html);
  const affectedChapterIds: string[] = [];
  const affectedNovelIds = new Set<string>();
  for (const id of changedIds) {
    const document = getDocument(id);
    if (!document) continue;
    const chapters = all<{ id: string }>(
      "SELECT id FROM chapters WHERE instr(content, ?) > 0",
      [`data-document-id="${id}"`],
    ).map((row) => repo.getChapter(row.id)).filter((chapter): chapter is Chapter => chapter !== null);
    for (const chapter of chapters) {
      if (chapter.id === sourceChapterId) continue;
      const nextHtml = replaceDocumentSections(chapter.content, document);
      if (nextHtml === chapter.content) continue;
      updateChapterFromDocument(chapter.id, nextHtml, chapter);
      affectedChapterIds.push(chapter.id);
      affectedNovelIds.add(chapter.novelId);
    }
  }
  return { html: canonical, changed: changedIds.length > 0, affectedChapterIds, affectedNovelIds: [...affectedNovelIds] };
}

export type DocumentPlacement = "start" | "end" | "after";

/** 把一篇文档作为联动块插入章节。未指定 afterBlockId 的 after 等同于 end。 */
export function insertDocumentIntoChapter(
  chapterId: string,
  input: { documentId: string; position?: DocumentPlacement; afterBlockId?: string | null; expectedUpdatedAt?: string },
): { chapter: Chapter; document: DocumentFile; affectedNovelIds: string[] } {
  return tx(() => {
    const current = repo.getChapter(chapterId);
    if (!current) throw new ApiError("章节不存在", 404);
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== current.updatedAt) {
      throw new ApiError("章节已有新修改，请刷新后再插入。", 409);
    }
    const document = getDocument(input.documentId);
    if (!document) throw new ApiError("文档不存在", 404);
    const hydrated = hydrateChapterDocuments(current.content);
    const { blocks } = blocksWithIds(hydrated);
    let index = blocks.length;
    if (input.position === "start") index = 0;
    else if (input.position === "after") {
      const after = blocks.findIndex((block) => block.id === input.afterBlockId);
      if (after < 0) throw new ApiError("要插入的段落已不存在，请刷新后重试。", 409);
      index = after + 1;
    }
    const section = renderDocumentSection(document, newBlockId());
    const html = [...blocks.map((block) => block.html).slice(0, index), section, ...blocks.map((block) => block.html).slice(index)].join("\n");
    const chapter = repo.updateChapter(chapterId, { content: html, wordCount: countWords(html) });
    replaceChapterBlocks(chapterId, toBlockRows(blocksWithIds(html).blocks), chapter.updatedAt);
    repo.markArchiveStale(chapterId);
    repo.markArchivesStaleAfter(current.novelId, current.orderIndex);
    return { chapter, document: getDocument(document.id) as DocumentFile, affectedNovelIds: [current.novelId] };
  });
}

export function deleteDocument(id: string): void {
  const document = getDocument(id);
  if (!document) throw new ApiError("文档不存在", 404);
  if (document.embedCount > 0) {
    throw new ApiError("这篇文档已插入作品正文，请先在对应章节中移除联动块后再删除。", 409);
  }
  run("DELETE FROM documents WHERE id = ?", [id]);
}
