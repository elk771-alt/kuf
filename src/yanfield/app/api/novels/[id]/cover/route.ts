import { mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { resolveDbPath } from "@/lib/db/data-path.mjs";
import * as repo from "@/lib/repo";
import { coverImageName } from "@/lib/cover";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BYTES = 3 * 1024 * 1024;
const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

function coversDir(): string {
  return path.join(path.dirname(resolveDbPath()), "covers");
}

/** 上传作品封面：接收 dataURL，落盘后把 coverKey 存成 file:<文件名>。 */
export const POST = handle<{ id: string }>(async (request, { params }) => {
  const novel = repo.getNovel(params.id);
  if (!novel) return notFound("作品不存在");
  const body = await readBody(request);
  const image = typeof body.image === "string" ? body.image : "";
  const match = /^data:image\/(png|jpe?g|webp);base64,(.+)$/.exec(image);
  if (!match) return bad("请选择 PNG、JPEG 或 WebP 图片");
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length === 0) return bad("图片内容为空");
  if (bytes.length > MAX_BYTES) return bad("封面图片请控制在 3MB 以内");
  const ext = match[1] === "jpeg" ? "jpg" : match[1];
  const dir = coversDir();
  await mkdir(dir, { recursive: true });
  const name = `${novel.id}-${Date.now().toString(36)}.${ext}`;
  await writeFile(path.join(dir, name), bytes);
  const previous = coverImageName(novel.coverKey);
  repo.updateNovel(novel.id, { coverKey: `file:${name}` });
  if (previous && previous !== name) {
    await unlink(path.join(dir, previous)).catch(() => undefined);
  }
  return ok({ coverKey: `file:${name}`, coverUrl: `/api/covers/${name}`, size: bytes.length, type: TYPES[ext] ?? "image/png" });
});

/** 删掉上传的封面，回到默认底色。 */
export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  const novel = repo.getNovel(params.id);
  if (!novel) return notFound("作品不存在");
  const previous = coverImageName(novel.coverKey);
  repo.updateNovel(novel.id, { coverKey: "ink" });
  if (previous) {
    const dir = coversDir();
    await unlink(path.join(dir, previous)).catch(() => undefined);
    const files = await readdir(dir).catch(() => [] as string[]);
    if (files.length === 0) await unlink(dir).catch(() => undefined);
  }
  return ok({ coverKey: "ink" });
});
