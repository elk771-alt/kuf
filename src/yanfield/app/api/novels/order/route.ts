import { bad, handle, ok } from "@/lib/api-utils";
import * as repo from "@/lib/repo";
import { readBody } from "@/app/api/_lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_ORDER_ITEMS = 10000;

/** 保存书架的自定义顺序：ids 按从左到右、从上到下的顺序排列。 */
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const ids = body.ids;
  if (!Array.isArray(ids) || ids.length > MAX_ORDER_ITEMS) return bad("作品顺序格式不正确");
  if (ids.some((id) => typeof id !== "string" || id.length === 0)) return bad("作品顺序格式不正确");
  repo.reorderNovels(ids as string[]);
  return ok({ ok: true });
});
