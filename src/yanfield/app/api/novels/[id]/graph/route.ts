import { handle, notFound, ok } from "@/lib/api-utils";
import { getGraph } from "@/lib/db/graph";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  if (!repo.getNovel(params.id)) return notFound("作品不存在");
  return ok(getGraph(params.id));
});
