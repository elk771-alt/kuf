import { mkdir } from "node:fs/promises";
import path from "node:path";
import { bad, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { defaultFileRoot, getFileSettings, saveFileSettings } from "@/lib/files";

export const runtime = "nodejs";

export async function GET() {
  return ok({ ...getFileSettings(), defaultRoot: defaultFileRoot() });
}

/** 设定作品文件夹的根目录；必须是绝对路径，能创建就保存。 */
export async function PATCH(request: Request) {
  const body = await readBody(request);
  const patch: { root?: string; autoBackup?: boolean; keepBackups?: number } = {};
  if (typeof body.autoBackup === "boolean") patch.autoBackup = body.autoBackup;
  if (Number.isFinite(Number(body.keepBackups))) patch.keepBackups = Number(body.keepBackups);
  const root = typeof body.root === "string" ? body.root.trim() : "";
  if (!root) {
    if (Object.keys(patch).length === 0) return bad("没有要保存的设置");
    return ok(saveFileSettings(patch));
  }
  if (!root) return bad("根目录不能为空");
  if (!path.isAbsolute(root)) return bad("请填写绝对路径，例如 /Users/你的名字/Documents/起笔");
  try {
    await mkdir(root, { recursive: true });
  } catch {
    return bad("这个目录无法创建，请换一个位置");
  }
  return ok(saveFileSettings({ ...patch, root }));
}
