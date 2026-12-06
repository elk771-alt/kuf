import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { getNovel } from "@/lib/repo";
import { getGraph } from "@/lib/db/graph";
import { runJsonTask } from "@/lib/ai/json-task";
import { getStructure, STORY_STRUCTURES } from "@/lib/story-structures";
import { readBody, requireString } from "@/app/api/_lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

interface ArrangedItem {
  id: string;
  beat?: string;
  rationale?: string;
}

/** AI 梳理素材连线：给一组素材排先后，并对应到某个故事结构的节拍。 */
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "novelId");
  const novel = getNovel(novelId);
  if (!novel) return notFound("作品不存在");
  const ids = Array.isArray(body.nodeIds) ? body.nodeIds.filter((id: unknown): id is string => typeof id === "string") : [];
  const structureId = typeof body.structureId === "string" ? body.structureId : "";
  if (ids.length < 2) return bad("至少选两条素材再梳理");
  if (ids.length > 30) return bad("一次最多梳理 30 条素材");

  const graph = getGraph(novelId);
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const materials = ids
    .map((id) => byId.get(id))
    .filter((node): node is NonNullable<typeof node> => Boolean(node) && (node!.kind === "note" || node!.kind === "fragment"));
  if (materials.length < 2) return bad("选中的节点里没有可梳理的素材");

  const structure = getStructure(structureId) ?? STORY_STRUCTURES[0];
  const beats = structure.beats.map((beat) => `${beat.zh}（${beat.purpose}）`).join("\n");
  const listing = materials
    .map((node, index) => `${index + 1}. id=${node.id}\n   标题：${node.title}\n   正文：${(node.body || "").slice(0, 260)}`)
    .join("\n");

  const result = (await runJsonTask({
    system: [
      "你是故事结构编辑，任务是把作者零散的素材排成一条有因果的线。",
      `使用这套结构：${structure.zh}。节拍如下：\n${beats}`,
      "规则：每条素材必须且只能出现一次；顺序要能看出因果推进，而不是简单按主题分类；",
      `每条给出对应的节拍名与一句理由。只输出 JSON：{"order":[{"id":"…","beat":"…","rationale":"…"}],"summary":"一句话说明这条线怎么走"}`,
    ].join("\n"),
    user: `作品：${novel.title}\n素材：\n${listing}`,
    maxTokens: 2000,
    temperature: 0.4,
    feature: "custom",
    novelId,
  })) as { order?: ArrangedItem[]; summary?: string };

  const seen = new Set<string>();
  const order: Array<{ id: string; title: string; beat: string; rationale: string }> = [];
  for (const item of Array.isArray(result.order) ? result.order : []) {
    if (!item || typeof item.id !== "string" || seen.has(item.id)) continue;
    const node = byId.get(item.id);
    if (!node) continue;
    seen.add(item.id);
    order.push({
      id: node.id,
      title: node.title,
      beat: typeof item.beat === "string" ? item.beat : "",
      rationale: typeof item.rationale === "string" ? item.rationale : "",
    });
  }
  // 模型漏掉的素材按原顺序补在末尾，保证「应用」后不丢东西。
  for (const node of materials) {
    if (!seen.has(node.id)) order.push({ id: node.id, title: node.title, beat: "", rationale: "" });
  }
  return ok({ order, summary: typeof result.summary === "string" ? result.summary : "", structure: { id: structure.id, zh: structure.zh, en: structure.en } });
});
