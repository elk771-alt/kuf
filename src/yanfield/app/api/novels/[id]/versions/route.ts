import { readBody, requireString } from "@/app/api/_lib/http";
import { handle, notFound, ok } from "@/lib/api-utils";
import { listBookVersions, saveBookVersion } from "@/lib/files";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function allChapters(novelId: string) {
  const tree = repo.getNovelTree(novelId);
  if (!tree) return [];
  return [...tree.looseChapters, ...tree.volumes.flatMap((volume) => volume.chapters)];
}

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const novel = repo.getNovel(params.id);
  if (!novel) return notFound("作品不存在");
  return ok({ items: await listBookVersions(novel) });
});

export const POST = handle<{ id: string }>(async (request, { params }) => {
  const novel = repo.getNovel(params.id);
  if (!novel) return notFound("作品不存在");
  const body = await readBody(request);
  const label = requireString(body, "label", "版本说明");
  const version = await saveBookVersion(novel, allChapters(params.id), label);
  return ok(version, 201);
});

export const maxDuration = 60;
