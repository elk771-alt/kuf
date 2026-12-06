import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { tx } from "@/lib/db";
import { blocksWithIds, toBlockRows } from "@/lib/blocks";
import { listChapterBlocks, replaceChapterBlocks } from "@/lib/db/chapter-blocks";
import * as repo from "@/lib/repo";
import { countWords } from "@/app/api/_lib/text";
import { readBody } from "@/app/api/_lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 把一段素材写进章末：按空行切段，每段一个 <p>。 */
export const POST = handle<{ id: string }>(async (request, { params }) => {
  const body = await readBody(request);
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return bad("要写入的内容不能为空");
  if (text.length > 20000) return bad("单次写入最多 20000 字");
  return tx(() => {
    const chapter = repo.getChapter(params.id);
    if (!chapter) return notFound("章节不存在");
    if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== chapter.updatedAt) {
      return bad("正文已有新修改，请刷新后再写入。", 409);
    }
    const paragraphs = text
      .split(/\n{2,}/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => `<p>${escapeHtml(part).replace(/\n/g, "<br>")}</p>`)
      .join("");
    const html = `${chapter.content}${paragraphs}`;
    const normalized = blocksWithIds(html);
    const updated = repo.updateChapter(chapter.id, { content: normalized.html, wordCount: countWords(normalized.html) });
    replaceChapterBlocks(chapter.id, toBlockRows(normalized.blocks), updated.updatedAt);
    repo.markArchiveStale(chapter.id);
    repo.markArchivesStaleAfter(chapter.novelId, chapter.orderIndex);
    return ok({ chapter: updated, blocks: listChapterBlocks(chapter.id) });
  });
});
