import { ApiError, handle, ok, readJson } from "@/lib/api-utils";
import { fetchWebMaterial } from "@/lib/materials";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (request) => {
  const body = await readJson<{ url?: string }>(request);
  if (!body.url || typeof body.url !== "string") throw new ApiError("请先贴一个网页链接", 400);
  try {
    return ok(await fetchWebMaterial(body.url));
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : "抓取失败", 400);
  }
});
