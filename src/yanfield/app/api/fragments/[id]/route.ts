import { handle, notFound, ok } from "@/lib/api-utils";
import { deleteFragment, getFragment, updateFragment } from "@/lib/db/fragments";
import { readBody } from "@/app/api/_lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const current = getFragment(params.id);
  if (!current) return notFound("碎片不存在");
  const body = await readBody(request);
  const status = body.status === "raw" || body.status === "used" || body.status === "archived" ? body.status : undefined;
  const fragment = updateFragment(params.id, {
    title: typeof body.title === "string" ? body.title : undefined,
    body: typeof body.body === "string" ? body.body : undefined,
    tags: Array.isArray(body.tags) ? body.tags.map((tag) => String(tag)) : undefined,
    status,
    usedChapterId: typeof body.usedChapterId === "string" || body.usedChapterId === null ? body.usedChapterId : undefined,
  });
  return ok(fragment);
});

export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (!getFragment(params.id)) return notFound("碎片不存在");
  deleteFragment(params.id);
  return ok({ deleted: true });
});
