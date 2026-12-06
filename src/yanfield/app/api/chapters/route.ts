import { bad, handle, notFound, ok } from "@/lib/api-utils";
import * as repo from "@/lib/repo";
import type { Chapter } from "@/lib/types";
import { countWords } from "@/app/api/_lib/text";
import { blocksWithIds, toBlockRows } from "@/lib/blocks";
import { replaceChapterBlocks } from "@/lib/db/chapter-blocks";
import { getTemplate, unitScaffoldHtml} from "@/lib/templates";
import { resolveTemplate } from "@/lib/template-registry";
import {
  pickFields,
  queryParam,
  readBody,
  requireQueryParam,
  requireString,
  type FieldSpec,
} from "@/app/api/_lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHAPTER_FIELDS: FieldSpec = {
  title: "str",
  content: "str",
  volumeId: "str|null",
  orderIndex: "num",
};

export const GET = handle(async (request) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  // 列表端点对父资源缺失保持宽松：级联删除后的陈旧请求返回空列表而不是 404
  if (!repo.getNovel(novelId)) return ok({ items: [] });
  let items = repo.listChapters(novelId, queryParam(request, "view") !== "summary");
  const volumeId = queryParam(request, "volumeId");
  if (volumeId) items = items.filter((chapter) => chapter.volumeId === volumeId);
  return ok({ items });
});

export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "novelId");
  if (!repo.getNovel(novelId)) return notFound("作品不存在");
  const input = pickFields<Chapter>(body, CHAPTER_FIELDS);
  if (typeof input.volumeId === "string") {
    const volume = repo.getVolume(input.volumeId);
    if (!volume || volume.novelId !== novelId) return bad("卷不存在或不属于该作品");
  }
  if (typeof input.title === "string" && !input.title.trim()) return bad("章节标题不能为空");
  // 没给正文时，按作品文体模板预置结构（剧本=场景标题/动作/对白，论文=摘要/方法…）。
  const novel = repo.getNovel(novelId);
  const scaffold = input.content === undefined ? unitScaffoldHtml(resolveTemplate(novel?.templateId)) : "";
  const chapter = repo.createChapter(novelId, {
    title: input.title,
    content: input.content ?? scaffold,
    volumeId: input.volumeId,
    orderIndex: input.orderIndex,
  });
  const content = input.content ?? scaffold;
  if (!content) return ok(chapter, { status: 201 });
  // 新建时带正文（或骨架）建段落投影，导入进来的稿子也能直接进脑图；正文本身不改写。
  const blocks = blocksWithIds(content);
  const saved = repo.updateChapter(chapter.id, { wordCount: countWords(content) });
  replaceChapterBlocks(chapter.id, toBlockRows(blocks.blocks), saved.updatedAt);
  return ok(saved, { status: 201 });
});
