import { handle, notFound, ok } from "@/lib/api-utils";
import * as repo from "@/lib/repo";
import { listSnapshots, snapshotBook } from "@/lib/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const novel = repo.getNovel(params.id);
  if (!novel) return notFound("作品不存在");
  const items = await listSnapshots(novel);
  return ok({ items });
});

export const POST = handle<{ id: string }>(async (_request, { params }) => {
  const novel = repo.getNovel(params.id);
  if (!novel) return notFound("作品不存在");
  const result = await snapshotBook(novel);
  return ok({ ...result, items: await listSnapshots(novel) });
});

export const maxDuration = 60;
