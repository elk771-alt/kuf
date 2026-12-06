import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import { bad, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { getFileSettings } from "@/lib/files";

export const runtime = "nodejs";

/** 只允许打开作品根目录内的路径，避免变成任意文件浏览器。 */
export async function POST(request: Request) {
  const body = await readBody(request);
  const target = typeof body.path === "string" ? path.resolve(body.path) : "";
  if (!target) return bad("缺少要打开的路径");
  const root = path.resolve(getFileSettings().root);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) return bad("只能打开作品文件夹里的内容");
  const exists = await stat(target).then(() => true).catch(() => false);
  if (!exists) return bad("这个路径还不存在，先导出一次");
  if (process.platform === "darwin") {
    spawn("open", [target], { detached: true, stdio: "ignore" }).unref();
  }
  return ok({ opened: target });
}
