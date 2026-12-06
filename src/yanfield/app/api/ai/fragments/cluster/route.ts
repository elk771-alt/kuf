import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { runJsonTask } from "@/lib/ai/json-task";
import { withLanguageDirective } from "@/lib/ai/prompts";
import { listFragmentsByIds } from "@/lib/db/fragments";
import { readBody } from "@/app/api/_lib/http";
import { parseClusters } from "@/lib/story-assembly";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const SYSTEM_ZH = [
  "你是小说编剧，负责把零散的写作碎片整理成事件卡。",
  "按人物、地点、时间与因果关系归组，合并重复，按叙事顺序排列。",
  "只输出 JSON，不要解释，不要代码围栏：",
  '{"clusters":[{"title":"事件名","summary":"两三句概括","characters":["名字"],"places":["地点"],"fragmentIds":["碎片 id"]}]}',
  "每条碎片必须且只能出现在一个 cluster 的 fragmentIds 里；不要编造不存在的 id。",
  "最多 8 张事件卡，宁可合并，不要拆得太碎。",
].join("\n");

const SYSTEM_EN = [
  "You are a story editor grouping loose writing fragments into event cards.",
  "Group by character, place, time and cause; merge duplicates; order them as a narrative.",
  "Reply with JSON only, no prose, no code fences:",
  '{"clusters":[{"title":"event name","summary":"two or three sentences","characters":["name"],"places":["place"],"fragmentIds":["fragment id"]}]}',
  "Every fragment must appear in exactly one cluster; never invent ids.",
  "At most 8 event cards; merge rather than split.",
].join("\n");

export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = typeof body.novelId === "string" ? body.novelId : "";
  if (!novelId || !repo.getNovel(novelId)) return notFound("作品不存在");
  const ids = Array.isArray(body.fragmentIds) ? body.fragmentIds.map((id) => String(id)) : [];
  if (ids.length === 0) return bad("先选择至少一条碎片");
  if (ids.length > 40) return bad("一次最多整理 40 条碎片，请分两次生成");
  const fragments = listFragmentsByIds(ids).filter((fragment) => fragment.novelId === novelId);
  if (fragments.length === 0) return bad("没有找到这些碎片");
  const locale = body.locale === "en" ? "en" : "zh";

  const material = fragments
    .map((fragment, index) => `[${index + 1}] id=${fragment.id}\n标题：${fragment.title || "（无）"}\n${fragment.body.slice(0, 600)}`)
    .join("\n\n");

  const parsed = await runJsonTask({
    system: withLanguageDirective(locale === "en" ? SYSTEM_EN : SYSTEM_ZH, locale),
    user: locale === "en" ? `Fragments:\n\n${material}` : `碎片：\n\n${material}`,
    maxTokens: 2600,
    feature: "custom",
    novelId,
  });

  return ok({ clusters: parseClusters(parsed, fragments.map((fragment) => fragment.id)) });
});
