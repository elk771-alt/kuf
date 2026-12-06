import { ApiError } from "@/lib/api-utils";
import type { StoryStructure } from "./story-structures";

export interface FragmentCluster {
  title: string;
  summary: string;
  characters: string[];
  places: string[];
  fragmentIds: string[];
}

export interface OutlineScene {
  title: string;
  summary: string;
}

export interface OutlineChapter {
  title: string;
  summary: string;
  goal: string;
  conflict: string;
  scenes: OutlineScene[];
  plotPoints: string[];
}

export interface OutlinePlan {
  title: string;
  volumes: Array<{ title: string; chapters: OutlineChapter[] }>;
}

const MAX_CHAPTERS_PER_VOLUME = 20;
const MAX_VOLUMES = 6;

function strings(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean).slice(0, limit);
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** 校验聚类结果：碎片必须全部覆盖、不能重复认领。 */
export function parseClusters(value: unknown, validIds: readonly string[]): FragmentCluster[] {
  const root = record(value);
  const raw = Array.isArray(root?.clusters) ? root.clusters : [];
  const allowed = new Set(validIds);
  const seen = new Set<string>();
  const clusters: FragmentCluster[] = [];

  for (const item of raw) {
    const entry = record(item);
    if (!entry) continue;
    const ids = strings(entry.fragmentIds, 200).filter((id) => allowed.has(id) && !seen.has(id));
    if (ids.length === 0) continue;
    ids.forEach((id) => seen.add(id));
    clusters.push({
      title: String(entry.title ?? "").trim().slice(0, 60) || `事件 ${clusters.length + 1}`,
      summary: String(entry.summary ?? "").trim().slice(0, 600),
      characters: strings(entry.characters, 8),
      places: strings(entry.places, 6),
      fragmentIds: ids,
    });
  }

  if (clusters.length === 0) throw new ApiError("没能把碎片归成事件，请再试一次。", 502);
  return clusters;
}

/** 校验并裁剪章纲：限制卷数、章数、场景数，防止模型跑飞。 */
export function parseOutlinePlan(value: unknown, structure: StoryStructure): OutlinePlan {
  const root = record(value);
  const rawVolumes = Array.isArray(root?.volumes) ? root.volumes : [];
  const volumes: OutlinePlan["volumes"] = [];

  for (const item of rawVolumes.slice(0, MAX_VOLUMES)) {
    const entry = record(item);
    if (!entry) continue;
    const rawChapters = Array.isArray(entry.chapters) ? entry.chapters : [];
    const chapters: OutlineChapter[] = [];
    for (const chapterItem of rawChapters.slice(0, MAX_CHAPTERS_PER_VOLUME)) {
      const chapter = record(chapterItem);
      if (!chapter) continue;
      const scenes = (Array.isArray(chapter.scenes) ? chapter.scenes : [])
        .map((scene) => record(scene))
        .filter((scene): scene is Record<string, unknown> => Boolean(scene))
        .map((scene) => ({
          title: String(scene.title ?? "").trim().slice(0, 60),
          summary: String(scene.summary ?? "").trim().slice(0, 400),
        }))
        .filter((scene) => scene.title || scene.summary)
        .slice(0, 6);
      chapters.push({
        title: String(chapter.title ?? "").trim().slice(0, 80) || `第 ${chapters.length + 1} 章`,
        summary: String(chapter.summary ?? "").trim().slice(0, 600),
        goal: String(chapter.goal ?? "").trim().slice(0, 300),
        conflict: String(chapter.conflict ?? "").trim().slice(0, 300),
        scenes,
        plotPoints: strings(chapter.plotPoints, 8),
      });
    }
    if (chapters.length === 0) continue;
    volumes.push({
      title: String(entry.title ?? "").trim().slice(0, 80) || structure.zh,
      chapters,
    });
  }

  if (volumes.length === 0) throw new ApiError("没生成出可用的章纲，请再试一次。", 502);
  return { title: String(root?.title ?? "").trim().slice(0, 120), volumes };
}
