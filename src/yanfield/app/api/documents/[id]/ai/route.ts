import { ApiError, handle, readJson } from "@/lib/api-utils";
import { DOCUMENT_AI_MODES, runDocumentAiStream, type DocumentAiHistoryMessage, type DocumentAiMode } from "@/lib/ai/document";
import { getDocument } from "@/lib/db/documents";
import { linkedSignal, sseResponse } from "../../../ai/sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 独立文档的 AI 协作：对话与快捷任务共用一个只含文档上下文的 SSE 入口。 */
export const POST = handle<{ id: string }>(async (req, { params }) => {
  const body = await readJson<Record<string, unknown>>(req);
  const mode = DOCUMENT_AI_MODES.includes(body.mode as DocumentAiMode) ? (body.mode as DocumentAiMode) : "chat";
  const instruction = typeof body.instruction === "string" ? body.instruction.trim() : "";
  if (instruction.length > 12_000) throw new ApiError("AI 指令过长，请缩短后再试。", 400);
  const selection = typeof body.selection === "string" ? body.selection.slice(0, 16_000) : "";
  if (!getDocument(params.id)) throw new ApiError("这篇文档已不存在。", 404);
  if (!instruction && mode === "chat") throw new ApiError("请告诉 AI 你想让它帮你做什么。", 400);
  if (["expand", "polish", "deai"].includes(mode) && !selection.trim()) {
    throw new ApiError("请先在正文中选中要处理的文字。", 400);
  }
  const documentText = typeof body.documentText === "string" ? body.documentText.slice(0, 400_000) : undefined;
  const documentTitle = typeof body.documentTitle === "string" ? body.documentTitle.slice(0, 300) : undefined;
  const history: DocumentAiHistoryMessage[] = Array.isArray(body.history)
    ? body.history
      .filter((item): item is DocumentAiHistoryMessage => Boolean(item) && typeof item === "object" &&
        ((item as { role?: unknown }).role === "user" || (item as { role?: unknown }).role === "assistant") &&
        typeof (item as { content?: unknown }).content === "string")
      .slice(-20)
      .map((item) => ({ role: item.role, content: item.content.slice(0, 20_000) }))
    : [];
  const locale = body.locale === "en" ? "en" : "zh";
  return sseResponse((signal) => runDocumentAiStream({
    documentId: params.id,
    mode,
    instruction,
    selection,
    documentText,
    documentTitle,
    history,
    locale,
    signal: linkedSignal(req, signal),
  }));
});
