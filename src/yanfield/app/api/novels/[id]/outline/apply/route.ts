import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { tx } from "@/lib/db";
import { readBody } from "@/app/api/_lib/http";
import { uid } from "@/lib/ui/cn";
import type { ScenePlan } from "@/lib/types";
import * as repo from "@/lib/repo";
import { getTemplate, unitScaffoldHtml} from "@/lib/templates";
import { resolveTemplate } from "@/lib/template-registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ApplyChapter {
  title: string;
  summary: string;
  goal: string;
  conflict: string;
  scenes: Array<{ title: string; summary: string }>;
  plotPoints: string[];
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizePlan(value: unknown): Array<{ title: string; chapters: ApplyChapter[] }> {
  const root = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const volumes = Array.isArray(root.volumes) ? root.volumes : [];
  return volumes
    .map((item) => item as Record<string, unknown>)
    .filter((item) => item && typeof item === "object")
    .slice(0, 6)
    .map((volume) => ({
      title: asString(volume.title),
      chapters: (Array.isArray(volume.chapters) ? volume.chapters : [])
        .map((item) => item as Record<string, unknown>)
        .filter((item) => item && typeof item === "object")
        .slice(0, 20)
        .map((chapter) => ({
          title: asString(chapter.title),
          summary: asString(chapter.summary),
          goal: asString(chapter.goal),
          conflict: asString(chapter.conflict),
          scenes: (Array.isArray(chapter.scenes) ? chapter.scenes : [])
            .map((scene) => scene as Record<string, unknown>)
            .filter((scene) => scene && typeof scene === "object")
            .slice(0, 6)
            .map((scene) => ({ title: asString(scene.title), summary: asString(scene.summary) })),
          plotPoints: (Array.isArray(chapter.plotPoints) ? chapter.plotPoints : []).map((point) => asString(point)).filter(Boolean).slice(0, 8),
        }))
        .filter((chapter) => chapter.title || chapter.summary),
    }))
    .filter((volume) => volume.chapters.length > 0);
}

/** 把确认过的章纲落成真实的卷、章与章纲；只写结构，不写正文。 */
export const POST = handle<{ id: string }>(async (request, { params }) => {
  if (!repo.getNovel(params.id)) return notFound("作品不存在");
  const body = await readBody(request);
  const plan = normalizePlan(body.plan);
  const template = resolveTemplate(repo.getNovel(params.id)?.templateId);
  if (plan.length === 0) return bad("没有可写入的章纲");

  const result = tx(() => {
    let volumeCount = 0;
    let chapterCount = 0;
    let sceneCount = 0;
    for (const volumeDraft of plan) {
      const volume = repo.createVolume(params.id, { title: volumeDraft.title || undefined });
      volumeCount += 1;
      for (const chapterDraft of volumeDraft.chapters) {
        const chapter = repo.createChapter(params.id, {
          title: chapterDraft.title || undefined,
          volumeId: volume.id,
          content: unitScaffoldHtml(template),
        });
        chapterCount += 1;
        const scenes: ScenePlan[] = chapterDraft.scenes.map((scene) => {
          sceneCount += 1;
          return {
            id: uid("sc"),
            title: scene.title,
            summary: scene.summary,
            purpose: "",
            characters: [],
            location: "",
            emotion: "",
          };
        });
        repo.saveBlueprint(chapter.id, {
          goal: chapterDraft.goal || chapterDraft.summary,
          conflict: chapterDraft.conflict,
          scenes,
          plotPoints: chapterDraft.plotPoints,
          notes: chapterDraft.summary,
        });
      }
    }
    return { volumes: volumeCount, chapters: chapterCount, scenes: sceneCount };
  });

  return ok(result);
});
