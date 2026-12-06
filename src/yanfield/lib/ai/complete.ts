import { ApiError } from "@/lib/api-utils";
import { addAiLog, getNovel, recordAiTokens } from "@/lib/repo";
import { getActiveStyleProfile } from "@/lib/db/style-profiles";
import type { ID } from "@/lib/types";
import type { ThinkingLevel } from "./thinking";
import { estimateTokens } from "@/lib/ui/cn";
import { clioLog } from "@/lib/log";
import { absorbUsage, contextTokens, resolveTarget, settleUsage, type UsageBox } from "./engine";
import { companionStyleText, type CompanionStyle } from "@/lib/companion-style";
import { withLanguageDirective } from "./prompts";
import { streamCompletion, type AiMessage } from "./provider";

export interface CompleteParams {
  novelId: ID;
  chapterId?: ID | null;
  /** 光标前的正文（客户端传入，含尚未保存的输入） */
  tail: string;
  locale: "zh" | "en";
  /** 一次续写最多多少字（设置项） */
  maxChars?: number;
  style?: CompanionStyle;
  customStyle?: string;
  signal?: AbortSignal;
}

const MAX_TAIL = 4000;

function systemPrompt(
  locale: "zh" | "en",
  styleRules: string,
  maxChars: number,
  style: CompanionStyle,
  customStyle: string,
): string {
  const styleText = companionStyleText(style, customStyle, locale);
  const lengthLine =
    locale === "en"
      ? `Aim for roughly ${Math.max(20, Math.round(maxChars * 0.7))}–${maxChars} English words. Stop at a line of dialogue or one complete beat, so the author can carry on.`
      : `长度约 ${Math.max(20, Math.round(maxChars * 0.7))}–${maxChars} 字；写到一句台词或一个完整动作就停，让作者接下去。`;
  const body =
    locale === "en"
      ? [
          "You are an inline writing companion. The author paused mid-scene; write the next beats that naturally follow the last line.",
          "Continue, do not expand: do not restate, summarize, or elaborate on what is already written. Start where the last sentence stops.",
          "Output prose only: no explanation, no quotes, no headings. Match the author's person, tense, voice and rhythm.",
          lengthLine,
          styleRules ? `Follow these style rules:\n${styleRules}` : "",
          styleText,
        ].filter(Boolean).join("\n")
      : [
          "你是行内写作伙伴。作者正在写正文、停笔了；你顺着最后一句话往下写。",
          "是往下续，不是扩写：不要复述、概括或展开已经写过的内容，从最后一句停下的地方接着写。",
          "只输出正文：不要解释、不要引号、不要标题。人称、时态、语气、节奏和上文一致。",
          lengthLine,
          styleRules ? `遵守以下文风守则：\n${styleRules}` : "",
          styleText,
        ].filter(Boolean).join("\n");
  return withLanguageDirective(body, locale);
}

/** 去掉模型偶尔带出的包裹引号与多余空白 */
export function cleanSuggestion(raw: string, maxChars = 80): string {
  const limit = Math.min(300, Math.max(20, maxChars));
  let text = (raw ?? "").replace(/\r\n/g, "\n").trim();
  text = text.replace(/^["'“”‘’「『]+/, "").replace(/["'“”‘’」』]+$/, "").trim();
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const end = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("！"), cut.lastIndexOf("？"), cut.lastIndexOf("\n"), cut.lastIndexOf("，"));
  return (end > 40 ? cut.slice(0, end + 1) : cut).trim();
}

/**
 * 伴写：给光标前的正文，返回一小段可以直接以「幽灵字」贴出的续写。
 * 同步返回（非流式），失败时抛错，由客户端静默忽略。
 */
export async function suggestCompletion(params: CompleteParams): Promise<{ text: string; provider: string; model: string }> {
  const startedAt = Date.now();
  if (!getNovel(params.novelId)) throw new ApiError(params.locale === "en" ? "This book no longer exists." : "这部作品已不存在。", 404);
  const maxChars = Math.min(300, Math.max(20, Math.round(params.maxChars ?? 80)));
  const tail = (params.tail ?? "").slice(-MAX_TAIL);
  if (tail.trim().length < 12) throw new ApiError(params.locale === "en" ? "Not enough text yet." : "正文还太短，先写几个字。", 400);

  const profile = getActiveStyleProfile();
  const styleRules = profile?.rules?.trim() ?? "";
  const target = resolveTarget("prose");
  clioLog("info", "companion", `${target.provider.kind}/${target.provider.name}/${target.model} · 前文 ${tail.length} 字`);

  const messages: AiMessage[] = [
    { role: "system", content: systemPrompt(params.locale, styleRules, maxChars, params.style ?? "profile", params.customStyle ?? "") },
    { role: "user", content: `${params.locale === "en" ? "Text so far" : "已写正文"}：\n${tail}` },
  ];
  const promptTokens = contextTokens(messages);
  const reported: UsageBox = { prompt: 0, completion: 0 };
  let accumulated = "";
  let truncatedOnly = false;
  const budget = Math.min(900, 240 + maxChars * 2);

  const runStream = async (thinkingLevel: ThinkingLevel, maxTokens: number) => {
    for await (const chunk of streamCompletion({
      provider: target.provider,
      model: target.model,
      thinkingLevel,
      messages,
      temperature: 0.75,
      maxTokens,
      signal: params.signal,
    })) {
      if (absorbUsage(chunk, reported)) continue;
      if (chunk.type === "delta") accumulated += chunk.text;
      else if (chunk.type === "done") break;
    }
  };

  try {
    // 伴写只要一口气的续写，明确关闭思考，否则推理模型的思考会先花光输出预算。
    await runStream("off", budget);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // 少数模型/服务不接受关闭思考：退回该模型的默认档，并给更大的输出预算。
    if (!accumulated && /thinking|reasoning|effort|思考/i.test(message)) {
      try {
        await runStream(target.thinkingLevel, Math.max(budget, 1600));
      } catch (retryError) {
        const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
        clioLog("error", "companion", `${target.provider.kind}/${target.provider.name}/${target.model}：${retryMessage}`, {
          baseUrl: target.provider.baseUrl || undefined,
          tailChars: tail.length,
          latencyMs: Date.now() - startedAt,
        });
        throw retryError;
      }
    } else {
      // 推理模型会把 token 预算先花在「思考」上，到达上限时 finish_reason=length。
      // 已收到的正文够用，不把它当作失败。
      const truncated = message.includes("长度限制") || message.includes("length limit");
      truncatedOnly = truncated;
      // 本地推理模型（如 Ollama 上的 gemma / qwen）常把预算全花在思考上，
      // 收到 0 字时用更大的额度再要一次；仍失败就静默等下一次停笔。
      if (truncated && !accumulated) {
        try {
          await runStream("off", Math.max(1600, budget * 4));
        } catch (retryError) {
          const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
          clioLog("warn", "companion", `${target.provider.kind}/${target.provider.name}/${target.model}：加大额度后仍被截断（${retryMessage.slice(0, 80)}）`, {
            baseUrl: target.provider.baseUrl || undefined,
            tailChars: tail.length,
            accumulated: accumulated.length,
            latencyMs: Date.now() - startedAt,
          });
        }
      }
      clioLog(truncated ? "warn" : "error", "companion", `${target.provider.kind}/${target.provider.name}/${target.model}：${message}`, {
        baseUrl: target.provider.baseUrl || undefined,
        tailChars: tail.length,
        accumulated: accumulated.length,
        latencyMs: Date.now() - startedAt,
      });
      if (!truncated) throw error;
    }
  }

  const text = cleanSuggestion(accumulated, maxChars);
  // 被截断且一个字都没收到时不打扰作者：静默返回空，等下一次停笔再试。
  if (!text && truncatedOnly) {
    return { text: "", provider: target.provider.name, model: target.model };
  }
  if (!text) throw new ApiError(params.locale === "en" ? "No suggestion this time." : "这次没有给出续写。", 502);
  const usage = settleUsage(promptTokens, estimateTokens(text), reported, Date.now() - startedAt);
  addAiLog({
    novelId: params.novelId,
    chapterId: params.chapterId ?? null,
    feature: "continue",
    provider: target.provider.name,
    model: target.model,
    promptTokens: usage.promptTokens,
    cachedInputTokens: usage.cachedInputTokens,
    cacheReportedInputTokens: usage.cacheReportedInputTokens,
    completionTokens: usage.completionTokens,
    latencyMs: usage.latencyMs,
    status: "ok",
    promptPreview: tail.slice(-400),
    responsePreview: text,
  });
  recordAiTokens(usage.totalTokens);
  return { text, provider: target.provider.name, model: target.model };
}
