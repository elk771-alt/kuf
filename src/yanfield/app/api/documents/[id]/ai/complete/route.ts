import { ApiError, handle, ok, readJson } from "@/lib/api-utils";
import { suggestDocumentCompletion } from "@/lib/ai/document";
import { isCompanionStyle } from "@/lib/companion-style";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 文档行内伴写：返回一小段可直接以幽灵字贴出的续写。 */
export const POST = handle<{ id: string }>(async (req, { params }) => {
  const body = await readJson<Record<string, unknown>>(req);
  const tail = typeof body.tail === "string" ? body.tail : "";
  const locale = body.locale === "en" ? "en" : "zh";
  const maxChars = typeof body.maxChars === "number" && Number.isFinite(body.maxChars) ? body.maxChars : undefined;
  const style = isCompanionStyle(body.style) ? body.style : undefined;
  const customStyle = typeof body.customStyle === "string" ? body.customStyle.slice(0, 300) : "";
  if (!tail.trim()) throw new ApiError("正文还太短，先写几个字。", 400);
  const result = await suggestDocumentCompletion({ documentId: params.id, tail, locale, maxChars, style, customStyle, signal: req.signal });
  return ok({ text: result.text, provider: result.provider, model: result.model });
});
