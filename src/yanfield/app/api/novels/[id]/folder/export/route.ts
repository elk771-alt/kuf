import { handle, ok } from "@/lib/api-utils";
import { exportBookToFolder } from "@/lib/files";
import { getNovelTree } from "@/lib/repo";

export const runtime = "nodejs";

/** 把当前作品导出到作品文件夹：正文分章 + 素材汇总 + 整本 Markdown。 */
export const POST = handle<{ id: string }>(async (_request, { params }) => {
  const tree = getNovelTree(params.id);
  if (!tree) return ok({ error: "not found" }, 404);
  const chapters = [...tree.looseChapters, ...tree.volumes.flatMap((volume) => volume.chapters)];
  const result = await exportBookToFolder(tree.novel, chapters);
  return ok(result);
});
