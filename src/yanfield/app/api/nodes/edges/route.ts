import { handle, ok } from "@/lib/api-utils";
import { createEdge } from "@/lib/db/graph";
import { readBody, requireString } from "@/app/api/_lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "作品");
  const from = requireString(body, "from", "起点");
  const to = requireString(body, "to", "终点");
  return ok(createEdge(novelId, { from, to, kind: typeof body.kind === "string" ? body.kind : "order", label: typeof body.label === "string" ? body.label : "" }), { status: 201 });
});
