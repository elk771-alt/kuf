import { ApiError, handle, readJson } from "@/lib/api-utils";
import { runCompose, type ComposeMaterials } from "@/lib/ai/compose";
import { linkedSignal, sseResponse } from "../sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

function readMaterials(value: unknown): ComposeMaterials | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const flag = (key: string): boolean | undefined => (typeof record[key] === "boolean" ? (record[key] as boolean) : undefined);
  return {
    outline: flag("outline"),
    cards: flag("cards"),
    archives: flag("archives"),
    style: flag("style"),
    previous: flag("previous"),
  };
}

/** 伴写：按资料与指令续写/改写，SSE 回传纯正文 */
export const POST = handle(async (req) => {
  const body = await readJson<{
    novelId?: unknown;
    chapterId?: unknown;
    instruction?: unknown;
    selection?: unknown;
    extraText?: unknown;
    materials?: unknown;
    locale?: unknown;
  }>(req);
  const novelId = typeof body.novelId === "string" ? body.novelId : "";
  if (!novelId) throw new ApiError("缺少 novelId", 400);
  const chapterId = typeof body.chapterId === "string" && body.chapterId ? body.chapterId : null;
  const instruction = typeof body.instruction === "string" ? body.instruction : "";
  const selection = typeof body.selection === "string" ? body.selection : "";
  const extraText = typeof body.extraText === "string" ? body.extraText : "";
  if (!instruction.trim() && !selection.trim()) throw new ApiError("先告诉伴写要写什么", 400);
  const locale = body.locale === "en" ? "en" : "zh";
  return sseResponse((signal) =>
    runCompose({
      novelId,
      chapterId,
      instruction,
      selection,
      extraText,
      materials: readMaterials(body.materials),
      locale,
      signal: linkedSignal(req, signal),
    }),
  );
});
