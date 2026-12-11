import { bad, handle, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { getSearch, listItems, saveItems, updateItem } from "@/lib/db/material-search";
import { fetchPage } from "@/lib/material-search/search";
import { getNovel } from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 把选中的候选条目存进素材池。 */
export const POST = handle<{ id: string; searchId: string }>(async (request, { params }) => {
  if (!getNovel(params.id)) return bad("作品不存在", 404);
  const search = getSearch(params.searchId);
  if (!search || search.novelId !== params.id) return bad("检索记录不存在", 404);
  const body = await readBody(request);
  const ids = Array.isArray(body.ids) ? body.ids.map((id) => String(id)).filter(Boolean).slice(0, 60) : [];
  if (!ids.length) return bad("请先勾选要加入素材池的条目");
  // 抓取阶段被站点拦下的条目，存之前用本机浏览器再渲染一次。
  const thin = listItems(params.searchId).filter((item) => ids.includes(item.id) && !item.content).slice(0, 3);
  for (const item of thin) {
    const page = await fetchPage(item.url, undefined, { skipDirect: true, skipJina: true });
    if (page.text) {
      updateItem(item.id, {
        content: page.text.slice(0, 60000),
        title: item.title || page.title,
        paywalled: page.paywalled,
      });
    }
  }
  const result = saveItems(params.searchId, ids);
  if (!result.saved.length) return bad("选中的条目还没有正文，可以换个来源，或先补一段摘要");
  return ok({ items: result.saved, saved: result.saved.length, skipped: result.skipped }, { status: 201 });
});
