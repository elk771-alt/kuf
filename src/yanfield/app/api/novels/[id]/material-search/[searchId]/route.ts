import { bad, handle, ok } from "@/lib/api-utils";
import { deleteSearch, getSearch } from "@/lib/db/material-search";
import { getNovel } from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 一次检索的详情（含候选条目）。 */
export const GET = handle<{ id: string; searchId: string }>(async (_request, { params }) => {
  if (!getNovel(params.id)) return bad("作品不存在", 404);
  const search = getSearch(params.searchId);
  if (!search || search.novelId !== params.id) return bad("检索记录不存在", 404);
  return ok({ search });
});

/** 删掉一次检索记录，素材池里已存的素材不受影响。 */
export const DELETE = handle<{ id: string; searchId: string }>(async (_request, { params }) => {
  if (!getNovel(params.id)) return bad("作品不存在", 404);
  const search = getSearch(params.searchId);
  if (!search || search.novelId !== params.id) return bad("检索记录不存在", 404);
  deleteSearch(params.searchId);
  return ok({ ok: true });
});
