import { bad, handle, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { getItem, getSearch, updateItem } from "@/lib/db/material-search";
import { getNovel } from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 改标题 / 补正文（抓不到时作者自己贴一段）/ 标记不要。 */
export const PATCH = handle<{ id: string; searchId: string; itemId: string }>(async (request, { params }) => {
  if (!getNovel(params.id)) return bad("作品不存在", 404);
  const search = getSearch(params.searchId);
  if (!search || search.novelId !== params.id) return bad("检索记录不存在", 404);
  const item = getItem(params.itemId);
  if (!item || item.searchId !== params.searchId) return bad("条目不存在", 404);
  const body = await readBody(request);
  const patch: { title?: string; content?: string; status?: "candidate" | "dismissed" } = {};
  if (typeof body.title === "string" && body.title.trim()) patch.title = body.title.trim().slice(0, 120);
  if (typeof body.content === "string" && body.content.trim()) patch.content = body.content.slice(0, 60000);
  if (body.status === "dismissed" || body.status === "candidate") patch.status = body.status;
  const updated = updateItem(params.itemId, patch);
  return ok({ item: updated });
});
