import { handle, ok } from "@/lib/api-utils";
import { deleteEdge } from "@/lib/db/graph";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  deleteEdge(params.id);
  return ok({ deleted: true });
});
