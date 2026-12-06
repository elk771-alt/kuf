import { handle, notFound, ok } from "@/lib/api-utils";
import { restoreBookVersion } from "@/lib/files";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle<{ id: string; version: string }>(async (_request, { params }) => {
  const novel = repo.getNovel(params.id);
  if (!novel) return notFound("作品不存在");
  const result = await restoreBookVersion(novel, params.version);
  return ok(result);
});

export const maxDuration = 60;
