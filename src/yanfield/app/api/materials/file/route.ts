import { ApiError, handle, ok, readJson } from "@/lib/api-utils";
import { parseEpub, parsePlainText } from "@/lib/materials";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (request) => {
  const body = await readJson<{ name?: string; data?: string }>(request);
  if (!body.name || !body.data) throw new ApiError("缺少文件名或内容", 400);
  const data = Buffer.from(body.data, "base64");
  if (data.byteLength > 8 << 20) throw new ApiError("文件请控制在 8MB 以内", 400);
  try {
    if (/\.epub$/i.test(body.name)) return ok(await parseEpub(body.name, data));
    if (/\.(txt|md|markdown)$/i.test(body.name)) return ok(parsePlainText(body.name, data));
    throw new ApiError("目前支持 .txt / .md / .epub；PDF 请先复制文字，或另存为文本。", 400);
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : "读取失败", 400);
  }
});
