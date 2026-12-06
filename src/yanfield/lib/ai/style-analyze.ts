import { ApiError } from "@/lib/api-utils";
import { addAiLog, recordAiTokens } from "@/lib/repo";
import { STYLE_ANALYZE_SAMPLE_LIMIT, type StyleAnalysis } from "@/lib/style-profile";
import type { AiStreamEvent } from "@/lib/types";
import { estimateTokens, uid } from "@/lib/ui/cn";
import {
  absorbUsage,
  contextTokens,
  errorCode,
  errorMessage,
  handleChunk,
  resolveTarget,
  settleUsage,
  type UsageBox,
} from "./engine";
import { extractJson, withLanguageDirective } from "./prompts";
import { streamCompletion, type AiMessage } from "./provider";

/**
 * 从写作样本析出可复用的文风守则。
 * 不绑定作品，输出 JSON，流式回传分析文本后给出结构化结果。
 */
export interface StyleAnalyzeParams {
  name: string;
  sampleText: string;
  locale: "zh" | "en";
  signal?: AbortSignal;
}

function styleSystemPrompt(locale: "zh" | "en"): string {
  const body =
    locale === "en"
      ? [
          "You are a literary editor who reads writing samples and turns them into reusable craft rules.",
          "Reply with JSON only — no prose, no code fences:",
          '{"summary":"one sentence","traits":["...","..."],"rules":"one rule per line"}',
          "traits: 4-8 concrete observations about sentence length, diction, rhythm, viewpoint, imagery, dialogue habits, emotional curve, paragraph shape.",
          "rules: instructions another writer could follow to match the sample. Do not praise or judge the sample, and do not mention the author.",
        ].join("\n")
      : [
          "你是一位文学编辑，擅长从写作样本里析出可复用的写作风格规则。",
          "只输出 JSON，不要解释，不要代码围栏：",
          '{"summary":"一句话概括风格","traits":["要点1","要点2"],"rules":"多行写作守则，每条一行"}',
          "traits：4-8 条具体观察，落在句长、用词、节奏、视角、意象、对白习惯、情绪曲线、段落形状上。",
          "rules：写成另一位作者可以照着写的指令，不要评价样本好坏，也不要提到作者本人。",
        ].join("\n");
  return withLanguageDirective(body, locale);
}

function parseStyleAnalysis(text: string): StyleAnalysis | null {
  const parsed = extractJson(text);
  if (parsed && typeof parsed === "object") {
    const record = parsed as Record<string, unknown>;
    const traits = (Array.isArray(record.traits) ? record.traits : [])
      .map((item) => String(item).trim())
      .filter(Boolean)
      .slice(0, 12);
    const rules = typeof record.rules === "string" ? record.rules.trim() : "";
    const summary = typeof record.summary === "string" ? record.summary.trim() : "";
    if (traits.length > 0 || rules) return { summary, traits, rules };
  }
  // 模型没按 JSON 回时，退化成按行拆要点，至少不丢失分析结果。
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s\-*•\d.、)）]+/, "").trim())
    .filter((line) => line && !line.startsWith("{") && !line.startsWith("```"));
  if (lines.length === 0) return null;
  return { summary: "", traits: lines.slice(0, 8), rules: lines.join("\n") };
}

export async function* runStyleAnalyze(params: StyleAnalyzeParams): AsyncGenerator<AiStreamEvent> {
  const startedAt = Date.now();
  const locale = params.locale === "en" ? "en" : "zh";
  const sample = params.sampleText.trim().slice(0, STYLE_ANALYZE_SAMPLE_LIMIT);
  let target: ReturnType<typeof resolveTarget> | null = null;
  let accumulated = "";

  try {
    if (sample.length < 80) {
      throw new ApiError(
        locale === "en" ? "The sample is too short to analyze. Paste at least a few paragraphs." : "样本太短，至少贴入几段文字再分析。",
        400,
      );
    }
    target = resolveTarget("chat");
    yield { type: "meta", runId: uid("run"), feature: "custom", provider: target.provider.name, model: target.model };

    const messages: AiMessage[] = [
      { role: "system", content: styleSystemPrompt(locale) },
      {
        role: "user",
        content: `${locale === "en" ? "Profile" : "档案名"}：${params.name.trim() || "—"}\n\n${locale === "en" ? "Sample" : "样本"}：\n${sample}`,
      },
    ];
    const promptTokens = contextTokens(messages);
    const reported: UsageBox = { prompt: 0, completion: 0 };

    for await (const chunk of streamCompletion({
      provider: target.provider,
      model: target.model,
      thinkingLevel: target.thinkingLevel,
      messages,
      temperature: 0.3,
      maxTokens: 900,
      signal: params.signal,
    })) {
      if (absorbUsage(chunk, reported)) continue;
      const handled = handleChunk(chunk, (text) => {
        accumulated += text;
      });
      if (handled) yield handled;
    }

    const analysis = parseStyleAnalysis(accumulated);
    if (!analysis) {
      throw new ApiError(
        locale === "en"
          ? "The model returned no usable style analysis. Try again, or use a longer sample."
          : "模型没有给出可用的文风分析，请重试或换更长的样本。",
        502,
      );
    }
    const usage = settleUsage(promptTokens, estimateTokens(accumulated), reported, Date.now() - startedAt);
    addAiLog({
      novelId: null,
      chapterId: null,
      feature: "custom",
      provider: target.provider.name,
      model: target.model,
      promptTokens: usage.promptTokens,
      cachedInputTokens: usage.cachedInputTokens,
      cacheReportedInputTokens: usage.cacheReportedInputTokens,
      completionTokens: usage.completionTokens,
      latencyMs: usage.latencyMs,
      status: "ok",
      promptPreview: sample.slice(0, 600),
      responsePreview: accumulated.slice(0, 600),
    });
    recordAiTokens(usage.totalTokens);
    yield { type: "style-analysis", analysis };
    yield { type: "done", usage };
  } catch (error) {
    yield { type: "error", message: errorMessage(error), code: errorCode(error) };
    addAiLog({
      novelId: null,
      chapterId: null,
      feature: "custom",
      provider: target?.provider.name ?? "",
      model: target?.model ?? "",
      latencyMs: Date.now() - startedAt,
      status: "error",
      error: errorMessage(error),
    });
  }
}
