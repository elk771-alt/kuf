import { readBody } from "@/app/api/_lib/http";
import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { deleteKnowledge, getKnowledge, updateKnowledge } from "@/lib/db/knowledge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const entry = getKnowledge(params.id);
  return entry ? ok(entry) : notFound("知识条目不存在");
});

export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const body = await readBody(request);
  if (typeof body.body === "string" && body.body.length > 20000) return bad("知识条目请控制在 20000 字以内");
  const entry = updateKnowledge(params.id, {
    title: typeof body.title === "string" ? body.title : undefined,
    body: typeof body.body === "string" ? body.body : undefined,
    tags: Array.isArray(body.tags) ? body.tags.filter((tag): tag is string => typeof tag === "string") : undefined,
    source: typeof body.source === "string" ? body.source : undefined,
  });
  return entry ? ok(entry) : notFound("知识条目不存在");
});

export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  deleteKnowledge(params.id);
  return ok({ deleted: true });
});
