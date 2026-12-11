import { bad, handle, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { listSearches } from "@/lib/db/material-search";
import { getNovel } from "@/lib/repo";
import { normalizeCategories, runMaterialSearch } from "@/lib/material-search/agent";
import { sseResponse } from "@/app/api/ai/sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 240;

/** 这部作品做过的检索记录。 */
export const GET = handle<{ id: string }>(async (_request, { params }) => {
  if (!getNovel(params.id)) return bad("作品不存在", 404);
  return ok({ searches: listSearches(params.id) });
});

/** 发起一次全网检索：SSE 推 status / query / item / done。 */
export const POST = handle<{ id: string }>(async (request, { params }) => {
  if (!getNovel(params.id)) return bad("作品不存在", 404);
  const body = await readBody(request);
  const query = String(body.query ?? "").trim();
  if (query.length < 2 || query.length > 200) return bad("请用两个到两百字描述要找的素材");
  const target = Number.isFinite(Number(body.target)) ? Math.round(Number(body.target)) : 12;
  const categories = normalizeCategories(body.categories);
  return sseResponse((signal) => runMaterialSearch({ novelId: params.id, query, target, categories, signal }));
});
