import { bad, handle, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { createMaterialWithNode, listMaterials } from "@/lib/db/materials";
import { getGraph } from "@/lib/db/graph";
import { getNovel } from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  if (!getNovel(params.id)) return bad("作品不存在", 404);
  return ok({ items: listMaterials(params.id) });
});

/** 在素材池新建一篇素材，同时在画布上放一个指向它的节点。 */
export const POST = handle<{ id: string }>(async (request, { params }) => {
  if (!getNovel(params.id)) return bad("作品不存在", 404);
  const body = await readBody(request);
  const title = String(body.title ?? "").trim();
  const content = String(body.content ?? "");
  const x = Number.isFinite(Number(body.x)) ? Number(body.x) : undefined;
  const y = Number.isFinite(Number(body.y)) ? Number(body.y) : undefined;
  const material = createMaterialWithNode(params.id, {
    title: title || "未命名素材",
    content,
    color: typeof body.color === "string" ? body.color : "",
  }, { x, y });
  const node = getGraph(params.id).nodes.find((item) => item.refKind === "material" && item.refId === material.id) ?? null;
  return ok({ material, node }, { status: 201 });
});
