import { readBody, requireString } from "@/app/api/_lib/http";
import { bad, handle, ok } from "@/lib/api-utils";
import { createKnowledge, listKnowledge } from "@/lib/db/knowledge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (request) => {
  const query = new URL(request.url).searchParams.get("q") ?? "";
  return ok({ items: listKnowledge(query) });
});

export const POST = handle(async (request) => {
  const body = await readBody(request);
  const title = requireString(body, "title", "标题");
  if (String(body.body ?? "").length > 20000) return bad("知识条目请控制在 20000 字以内");
  return ok(createKnowledge({
    title,
    body: typeof body.body === "string" ? body.body : "",
    tags: Array.isArray(body.tags) ? body.tags.filter((tag): tag is string => typeof tag === "string") : [],
    source: typeof body.source === "string" ? body.source : "",
  }), { status: 201 });
});
