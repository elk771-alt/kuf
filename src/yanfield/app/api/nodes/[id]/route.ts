import { handle, ok } from "@/lib/api-utils";
import { deleteNode, getNode, updateNode, type GraphNodePatch } from "@/lib/db/graph";
import { readBody } from "@/app/api/_lib/http";
import { updateMaterial, textToMaterialHtml } from "@/lib/db/materials";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const body = await readBody(request);
  const patch: GraphNodePatch = {
    title: typeof body.title === "string" ? body.title : undefined,
    body: typeof body.body === "string" ? body.body : undefined,
    tags: Array.isArray(body.tags) ? body.tags.map((tag) => String(tag)) : undefined,
    status: typeof body.status === "string" ? (body.status as GraphNodePatch["status"]) : undefined,
    color: typeof body.color === "string" ? body.color : undefined,
    parentId: typeof body.parentId === "string" ? body.parentId : undefined,
    clearParent: body.parentId === null,
    chapterId: typeof body.chapterId === "string" || body.chapterId === null ? body.chapterId : undefined,
    x: typeof body.x === "number" ? body.x : undefined,
    y: typeof body.y === "number" ? body.y : undefined,
    w: typeof body.w === "number" ? body.w : undefined,
    h: typeof body.h === "number" ? body.h : undefined,
    collapsed: typeof body.collapsed === "boolean" ? body.collapsed : undefined,
  };
  const existing = getNode(params.id);
  if (existing?.refKind === "material" && existing.refId) {
    const materialPatch: { title?: string; content?: string } = {};
    if (patch.title !== undefined) materialPatch.title = patch.title;
    if (patch.body !== undefined) materialPatch.content = textToMaterialHtml(patch.body);
    if (Object.keys(materialPatch).length > 0) updateMaterial(existing.refId, materialPatch);
  }
  return ok(updateNode(params.id, patch));
});

export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (getNode(params.id)) deleteNode(params.id);
  return ok({ deleted: true });
});
