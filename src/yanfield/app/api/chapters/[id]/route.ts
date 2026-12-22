import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { tx } from "@/lib/db";
import * as repo from "@/lib/repo";
import type { Chapter } from "@/lib/types";
import { countWords } from "@/app/api/_lib/text";
import { blocksWithIds, toBlockRows } from "@/lib/blocks";
import { replaceChapterBlocks } from "@/lib/db/chapter-blocks";
import { CHAPTER_STATUSES, pickEnum, pickFields, readBody, type FieldSpec } from "@/app/api/_lib/http";
import { maybeAutoSnapshot } from "@/lib/files";
import { hydrateChapterMaterials, syncChapterMaterialEdges, syncChapterMaterials } from "@/lib/db/materials";
import { hydrateChapterDocuments, syncChapterDocuments } from "@/lib/db/documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHAPTER_FIELDS: FieldSpec = {
  title: "str",
  content: "str",
  summary: "str",
  notes: "str",
  orderIndex: "num",
  wordCount: "num",
};

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const chapter = repo.getChapter(params.id);
  if (!chapter) return notFound("章节不存在");
  const content = hydrateChapterDocuments(hydrateChapterMaterials(chapter.content));
  return ok({ ...chapter, content, wordCount: countWords(content) });
});

export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const body = await readBody(request);
  const patch = pickFields<Chapter>(body, CHAPTER_FIELDS);
  const status = pickEnum(body, "status", CHAPTER_STATUSES, "章节状态");
  if (status) patch.status = status;
  if (typeof patch.title === "string") {
    patch.title = patch.title.trim();
    if (!patch.title) return bad("章节标题不能为空");
  }
  if (Object.keys(patch).length === 0) return bad("没有可更新的字段");
  if (typeof patch.content !== "string" && patch.wordCount !== undefined) {
    patch.wordCount = Math.max(0, Math.round(patch.wordCount));
  }
  const contentChanged = typeof patch.content === "string";
  let savedNovelId: string | null = null;
  let documentNovelIds: string[] = [];
  const result = tx(() => {
    const current = repo.getChapter(params.id);
    if (!current) return notFound("章节不存在");
    savedNovelId = current.novelId;
    if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) {
      return bad("章节已有新修改。请复制需要保留的内容，再打开已保存版本合并。", 409);
    }
    let blocks: ReturnType<typeof blocksWithIds> | null = null;
    if (contentChanged) {
      // 联动素材块：先把块内正文回写素材，章节自有段落不受影响。
      syncChapterMaterials(patch.content as string);
      syncChapterMaterialEdges(params.id, patch.content as string);
      // 联动文档：章节里改过的正文回写文档，再刷新所有嵌入同一篇文档的章节。
      const syncedDocuments = syncChapterDocuments(patch.content as string, params.id);
      patch.content = syncedDocuments.html;
      documentNovelIds = syncedDocuments.affectedNovelIds;
      // 正文原样落库（编辑器负责带 ID），投影用派生 ID 建；字数以服务端为准。
      blocks = blocksWithIds(patch.content as string);
      patch.wordCount = countWords(patch.content as string);
    }
    const next = repo.updateChapter(params.id, patch);
    if (blocks) {
      replaceChapterBlocks(params.id, toBlockRows(blocks.blocks), next.updatedAt);
      const before = blocksWithIds(current.content).blocks.map((block) => block.text).join("\n");
      const after = blocks.blocks.map((block) => block.text).join("\n");
      if (before !== after) {
        repo.markArchiveStale(params.id);
        repo.markArchivesStaleAfter(current.novelId, current.orderIndex);
      }
    }
    return ok(next);
  });
  // 快照放在事务外：VACUUM INTO 不能在事务里执行；失败静默，不打断保存。
  if (contentChanged && savedNovelId) {
    for (const novelId of new Set([savedNovelId, ...documentNovelIds])) {
      const novel = repo.getNovel(novelId);
      if (novel) void maybeAutoSnapshot(novel);
    }
  }
  return result;
});

export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (!repo.getChapter(params.id)) return notFound("章节不存在");
  repo.deleteChapter(params.id);
  return ok({ ok: true });
});
