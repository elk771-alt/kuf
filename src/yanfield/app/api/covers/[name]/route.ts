import { readFile } from "node:fs/promises";
import path from "node:path";
import { resolveDbPath } from "@/lib/db/data-path.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

/** 读取上传的封面图。文件名由作品封面接口生成，禁止路径穿越。 */
export async function GET(_request: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  if (!/^[a-z0-9._-]+\.(?:png|jpe?g|webp)$/i.test(name)) {
    return new Response("Not found", { status: 404 });
  }
  const file = path.join(path.dirname(resolveDbPath()), "covers", name);
  try {
    const bytes = await readFile(file);
    const ext = name.split(".").pop()?.toLowerCase() ?? "png";
    return new Response(bytes, {
      headers: {
        "content-type": TYPES[ext] ?? "application/octet-stream",
        "cache-control": "private, max-age=86400",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
