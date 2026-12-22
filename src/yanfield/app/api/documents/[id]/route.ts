import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { deleteDocument, getDocument, updateDocument } from "@/lib/db/documents";
import { maybeAutoSnapshot } from "@/lib/files";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const document = getDocument(params.id);
  if (!document) return notFound("文档不存在");
  return ok(document);
});

export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const body = await readBody(request);
  const patch: { title?: string; content?: string } = {};
  if (typeof body.title === "string") patch.title = body.title;
  if (typeof body.content === "string") patch.content = body.content;
  if (Object.keys(patch).length === 0) return bad("没有可更新的字段");
  if (patch.content?.includes("data-document-id")) return bad("文档正文不能包含其他文档的联动块");
  const result = updateDocument(params.id, {
    ...patch,
    expectedUpdatedAt: typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : undefined,
  });
  for (const novelId of result.affectedNovelIds) {
    const novel = repo.getNovel(novelId);
    if (novel) void maybeAutoSnapshot(novel);
  }
  return ok(result.document);
});

export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  deleteDocument(params.id);
  return ok({ ok: true });
});
