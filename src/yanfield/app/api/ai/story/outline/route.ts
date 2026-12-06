import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { runJsonTask } from "@/lib/ai/json-task";
import { withLanguageDirective } from "@/lib/ai/prompts";
import { readBody } from "@/app/api/_lib/http";
import { parseOutlinePlan, type FragmentCluster } from "@/lib/story-assembly";
import { getStructure } from "@/lib/story-structures";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

function clusterSummary(clusters: FragmentCluster[]): string {
  return clusters
    .map((cluster, index) => `[${index + 1}] ${cluster.title}\n${cluster.summary}\n人物：${cluster.characters.join("、") || "未定"}；地点：${cluster.places.join("、") || "未定"}；碎片 ${cluster.fragmentIds.length} 条`)
    .join("\n\n");
}

export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = typeof body.novelId === "string" ? body.novelId : "";
  if (!novelId || !repo.getNovel(novelId)) return notFound("作品不存在");
  const structure = getStructure(typeof body.structureId === "string" ? body.structureId : "");
  if (!structure) return bad("没有这个结构");
  const rawClusters = Array.isArray(body.clusters) ? body.clusters : [];
  const clusters: FragmentCluster[] = rawClusters
    .map((item) => item as Record<string, unknown>)
    .filter((item) => item && typeof item === "object")
    .map((item) => ({
      title: String(item.title ?? "").slice(0, 60),
      summary: String(item.summary ?? "").slice(0, 600),
      characters: Array.isArray(item.characters) ? item.characters.map((value) => String(value)).slice(0, 8) : [],
      places: Array.isArray(item.places) ? item.places.map((value) => String(value)).slice(0, 6) : [],
      fragmentIds: Array.isArray(item.fragmentIds) ? item.fragmentIds.map((value) => String(value)) : [],
    }))
    .slice(0, 40);
  if (clusters.length === 0) return bad("先整理出事件卡");
  const locale = body.locale === "en" ? "en" : "zh";

  const beatLines = structure.beats
    .map((beat, index) => `${index + 1}. ${locale === "en" ? beat.en : beat.zh}（${beat.purpose}）`)
    .join("\n");
  const title = locale === "en" ? repo.getNovel(novelId)?.title ?? "" : repo.getNovel(novelId)?.title ?? "";

  const system = withLanguageDirective(
    locale === "en"
      ? [
          `You are a story architect. Turn event cards into a chapter outline using the "${structure.en}" structure.`,
          "Structure beats:",
          beatLines,
          "Reply with JSON only:",
          '{"title":"book title suggestion","volumes":[{"title":"volume title","chapters":[{"title":"chapter title","summary":"what happens","goal":"chapter goal","conflict":"core conflict","scenes":[{"title":"scene","summary":"what happens"}],"plotPoints":["beat"]}]}]}',
          "Use 1–3 volumes, 3–10 chapters per volume, one to three scenes per chapter, 1–4 plot points per chapter.",
          "Keep the characters and places from the event cards; do not invent a new cast.",
          "Chapter titles should be concrete, not 'Chapter 1'.",
        ].join("\n")
      : [
          `你是故事结构师。把事件卡组织成章纲，使用「${structure.zh}」结构。`,
          "结构节拍：",
          beatLines,
          "只输出 JSON，不要解释：",
          '{"title":"书名建议","volumes":[{"title":"卷名","chapters":[{"title":"章名","summary":"本章发生什么","goal":"本章目标","conflict":"核心冲突","scenes":[{"title":"场景","summary":"发生什么"}],"plotPoints":["节点"]}]}]}',
          "1–3 卷，每卷 3–10 章，每章 1–3 个场景、1–4 个情节节点。",
          "沿用事件卡里的人物和地点，不要另造主角。",
          "章名要具体，不要写「第一章」。",
        ].join("\n"),
    locale,
  );

  const user = locale === "en"
    ? [`Novel: ${title}`, `Structure: ${structure.en}`, `Event cards:\n\n${clusterSummary(clusters)}`].join("\n\n")
    : [`作品：${title}`, `结构：${structure.zh}`, `事件卡：\n\n${clusterSummary(clusters)}`].join("\n\n");

  const parsed = await runJsonTask({ system, user, maxTokens: 4200, feature: "custom", novelId, temperature: 0.5 });
  return ok({ plan: parseOutlinePlan(parsed, structure), structureId: structure.id });
});
