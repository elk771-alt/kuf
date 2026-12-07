import { handle, ok } from "@/lib/api-utils";
import { createNode, type GraphNodeInput } from "@/lib/db/graph";
import { readBody, requireString } from "@/app/api/_lib/http";
import * as repo from "@/lib/repo";
import { createMaterial, textToMaterialHtml } from "@/lib/db/materials";
import { stripHtml } from "@/lib/ui/cn";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "作品");
  if (!repo.getNovel(novelId)) return ok({ error: "作品不存在" }, { status: 404 });
  const input: GraphNodeInput = {
    kind: typeof body.kind === "string" ? (body.kind as GraphNodeInput["kind"]) : "fragment",
    title: typeof body.title === "string" ? body.title : "",
    body: typeof body.body === "string" ? body.body : "",
    tags: Array.isArray(body.tags) ? body.tags.map((tag) => String(tag)) : [],
    parentId: typeof body.parentId === "string" ? body.parentId : null,
    chapterId: typeof body.chapterId === "string" ? body.chapterId : null,
    x: typeof body.x === "number" ? body.x : 0,
    y: typeof body.y === "number" ? body.y : 0,
    color: typeof body.color === "string" ? body.color : "",
    source: typeof body.source === "string" ? body.source : "canvas",
  };
  if ((input.kind === "fragment" || input.kind === "note") && !body.refKind) {
    const content = textToMaterialHtml(input.body ?? "");
    const material = createMaterial(novelId, {
      title: input.title || "未命名素材",
      content,
    });
    input.title = material.title;
    input.body = stripHtml(content).slice(0, 500);
    input.refKind = "material";
    input.refId = material.id;
  }
  return ok(createNode(novelId, input), { status: 201 });
});
