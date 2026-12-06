import { handle, notFound, ok } from "@/lib/api-utils";
import { createFragment, listFragments } from "@/lib/db/fragments";
import { readBody, requireString } from "@/app/api/_lib/http";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (request, { params }) => {
  if (!repo.getNovel(params.id)) return notFound("作品不存在");
  const status = new URL(request.url).searchParams.get("status");
  const filter = status === "raw" || status === "used" || status === "archived" ? status : undefined;
  return ok({ items: listFragments(params.id, filter) });
});

export const POST = handle<{ id: string }>(async (request, { params }) => {
  if (!repo.getNovel(params.id)) return notFound("作品不存在");
  const body = await readBody(request);
  const text = requireString(body, "body", "碎片正文");
  const tags = Array.isArray(body.tags) ? body.tags.map((tag) => String(tag)) : [];
  const fragment = createFragment(params.id, {
    title: typeof body.title === "string" ? body.title : "",
    body: text,
    tags,
    source: typeof body.source === "string" ? body.source : "manual",
  });
  return ok(fragment, { status: 201 });
});
