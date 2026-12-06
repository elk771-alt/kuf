import { ApiError, handle, ok, readJson } from "@/lib/api-utils";
import { suggestCompletion } from "@/lib/ai/complete";
import { isCompanionStyle } from "@/lib/companion-style";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 伴写：给光标前正文，返回一小段行内续写（同步 JSON，供幽灵字使用） */
export const POST = handle(async (req) => {
  const body = await readJson<{
    novelId?: unknown;
    chapterId?: unknown;
    tail?: unknown;
    locale?: unknown;
    maxChars?: unknown;
    style?: unknown;
    customStyle?: unknown;
  }>(req);
  const novelId = typeof body.novelId === "string" ? body.novelId : "";
  if (!novelId) throw new ApiError("缺少 novelId", 400);
  const chapterId = typeof body.chapterId === "string" && body.chapterId ? body.chapterId : null;
  const tail = typeof body.tail === "string" ? body.tail : "";
  const locale = body.locale === "en" ? "en" : "zh";
  const maxChars = typeof body.maxChars === "number" && Number.isFinite(body.maxChars) ? body.maxChars : undefined;
  const style = isCompanionStyle(body.style) ? body.style : undefined;
  const customStyle = typeof body.customStyle === "string" ? body.customStyle.slice(0, 300) : "";
  const result = await suggestCompletion({ novelId, chapterId, tail, locale, maxChars, style, customStyle, signal: req.signal });
  return ok({ text: result.text, provider: result.provider, model: result.model });
});
