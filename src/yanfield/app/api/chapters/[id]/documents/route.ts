import { bad, handle, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { insertDocumentIntoChapter, type DocumentPlacement } from "@/lib/db/documents";
import { maybeAutoSnapshot } from "@/lib/files";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle<{ id: string }>(async (request, { params }) => {
  const body = await readBody(request);
  if (typeof body.documentId !== "string" || !body.documentId) return bad("请选择要插入的文档");
  if (body.position !== undefined && !["start", "end", "after"].includes(String(body.position))) {
    return bad("插入位置无效");
  }
  if (body.position === "after" && typeof body.afterBlockId !== "string") {
    return bad("请选择要插入到的段落");
  }
  const result = insertDocumentIntoChapter(params.id, {
    documentId: body.documentId,
    position: body.position as DocumentPlacement | undefined,
    afterBlockId: typeof body.afterBlockId === "string" ? body.afterBlockId : null,
    expectedUpdatedAt: typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : undefined,
  });
  const novel = repo.getNovel(result.chapter.novelId);
  if (novel) void maybeAutoSnapshot(novel);
  return ok({ chapter: result.chapter, document: result.document });
});
