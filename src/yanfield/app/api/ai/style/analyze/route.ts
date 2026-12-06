import { ApiError, handle, readJson } from "@/lib/api-utils";
import { runStyleAnalyze } from "@/lib/ai/style-analyze";
import { linkedSignal, sseResponse } from "../../sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** 从写作样本析出文风守则（SSE 流式，输出 style-analysis 事件） */
export const POST = handle(async (req) => {
  const body = await readJson<{ name?: unknown; sampleText?: unknown; locale?: unknown }>(req);
  const sampleText = typeof body.sampleText === "string" ? body.sampleText : "";
  if (!sampleText.trim()) throw new ApiError("缺少 sampleText", 400);
  const name = typeof body.name === "string" ? body.name : "";
  const locale = body.locale === "en" ? "en" : "zh";
  return sseResponse((signal) => runStyleAnalyze({ name, sampleText, locale, signal: linkedSignal(req, signal) }));
});
