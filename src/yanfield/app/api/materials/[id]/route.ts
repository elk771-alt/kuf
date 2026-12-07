import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { deleteMaterial, getMaterial, updateMaterial } from "@/lib/db/materials";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const material = getMaterial(params.id);
  if (!material) return notFound("素材不存在");
  return ok(material);
});

export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  if (!getMaterial(params.id)) return notFound("素材不存在");
  const body = await readBody(request);
  const patch: Record<string, string> = {};
  for (const key of ["title", "content", "summary", "tags", "color"] as const) {
    if (typeof body[key] === "string") patch[key] = body[key] as string;
  }
  if (typeof patch.content === "string" && patch.content.includes("data-material-id")) {
    return bad("素材正文不能包含其他素材的联动块");
  }
  const material = updateMaterial(params.id, patch);
  return material ? ok(material) : notFound("素材不存在");
});

export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (!getMaterial(params.id)) return notFound("素材不存在");
  deleteMaterial(params.id);
  return ok({ ok: true });
});
