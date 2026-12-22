import { handle, notFound, ok } from "@/lib/api-utils";
import { getDocument } from "@/lib/db/documents";
import { storeDocumentFile } from "@/lib/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 把当前文档（数据库里的最新版本）写到本地文件夹，返回可读的 Markdown 文件路径。 */
export const POST = handle<{ id: string }>(async (_request, { params }) => {
  const document = getDocument(params.id);
  if (!document) return notFound("文档不存在");
  return ok(await storeDocumentFile(document));
});
