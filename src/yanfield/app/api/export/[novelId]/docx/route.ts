import { notFound } from "@/lib/api-utils";
import { handle } from "@/lib/api-utils";
import * as repo from "@/lib/repo";
import { buildDocx } from "@/app/api/_lib/docx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ novelId: string }>(async (_request, { params }) => {
  const tree = repo.getNovelTree(params.novelId);
  if (!tree) return notFound("作品不存在");
  const chapters = [
    ...tree.looseChapters,
    ...tree.volumes.flatMap((volume) => volume.chapters),
  ];
  const buffer = buildDocx(tree.novel, chapters);
  const filename = `${tree.novel.title || "未命名"}.docx`;
  return new Response(new Uint8Array(buffer), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "cache-control": "no-store",
    },
  });
});
