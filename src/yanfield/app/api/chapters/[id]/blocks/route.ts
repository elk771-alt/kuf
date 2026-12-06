import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { tx } from "@/lib/db";
import { blocksWithIds, reorderBlockHtml, toBlockRows } from "@/lib/blocks";
import { listChapterBlocks, replaceChapterBlocks } from "@/lib/db/chapter-blocks";
import * as repo from "@/lib/repo";
import type { Chapter } from "@/lib/types";
import { countWords } from "@/app/api/_lib/text";
import { readBody } from "@/app/api/_lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 章节的段落块列表（脑图与顺序调整的读取入口）。 */
export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const chapter = repo.getChapter(params.id);
  if (!chapter) return notFound("章节不存在");
  const content = blocksWithIds(chapter.content).blocks;
  const textById = new Map(content.map((block) => [block.id, block.text]));
  return ok({
    chapterId: chapter.id,
    updatedAt: chapter.updatedAt,
    blocks: listChapterBlocks(chapter.id).map((block) => ({ ...block, text: textById.get(block.id) ?? block.preview })),
  });
});

/**
 * 重排章内段落。只接受当前块集合的一个排列；顺序与正文不一致时整单拒绝。
 * 用 expectedUpdatedAt 挡住「脑图在改、正文也在改」的并发覆盖。
 */
export const POST = handle<{ id: string }>(async (request, { params }) => {
  const body = await readBody(request);
  const order = body.order;
  if (!Array.isArray(order) || order.some((id) => typeof id !== "string" || !id)) {
    return bad("段落顺序无效，请刷新脑图后重试");
  }
  return tx(() => {
    const chapter = repo.getChapter(params.id);
    if (!chapter) return notFound("章节不存在");
    if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== chapter.updatedAt) {
      return bad("正文已有新修改，请刷新后再调整段落顺序。", 409);
    }
    const normalized = blocksWithIds(chapter.content);
    const html = reorderBlockHtml(normalized.html, order as string[]);
    if (html === null) return bad("段落已变化，请刷新脑图后再试。", 409);
    const updated: Chapter = repo.updateChapter(chapter.id, { content: html, wordCount: countWords(html) });
    replaceChapterBlocks(chapter.id, toBlockRows(blocksWithIds(html).blocks), updated.updatedAt);
    repo.markArchiveStale(chapter.id);
    repo.markArchivesStaleAfter(chapter.novelId, chapter.orderIndex);
    return ok({ chapter: updated, blocks: listChapterBlocks(chapter.id) });
  });
});
