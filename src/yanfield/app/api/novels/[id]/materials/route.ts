import { bad, handle, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { createMaterial, listMaterials } from "@/lib/db/materials";
import { createNode, getGraph } from "@/lib/db/graph";
import { getNovel } from "@/lib/repo";
import { stripHtml } from "@/lib/ui/cn";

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
  const material = createMaterial(params.id, {
    title: title || "未命名素材",
    content,
    color: typeof body.color === "string" ? body.color : "",
  });
  const graph = getGraph(params.id);
  const x = Number.isFinite(Number(body.x)) ? Number(body.x) : 80 + (graph.nodes.length % 5) * 240;
  const y = Number.isFinite(Number(body.y)) ? Number(body.y) : 120 + Math.floor(graph.nodes.length / 5) * 180;
  const node = createNode(params.id, {
    kind: "fragment",
    title: material.title,
    body: stripHtml(content).slice(0, 500),
    refKind: "material",
    refId: material.id,
    x,
    y,
    source: "materials",
  });
  return ok({ material, node }, { status: 201 });
});
