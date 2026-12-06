import { ok } from "@/lib/api-utils";
import { handle } from "@/lib/api-utils";
import { ensureBookDir, getFileSettings } from "@/lib/files";
import { getNovel } from "@/lib/repo";

export const runtime = "nodejs";

/** 建好这本书的作品文件夹（正文/素材/导出/备份），返回路径。 */
export const POST = handle<{ id: string }>(async (_request, { params }) => {
  const novel = getNovel(params.id);
  if (!novel) return ok({ error: "not found" }, 404);
  const { dir, created } = await ensureBookDir(novel);
  return ok({ dir, created, root: getFileSettings().root });
});
