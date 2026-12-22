/**
 * 独立文档的 AI 写作助手。
 *
 * 书稿的上下文、会话与提案都长在 novel/chapter 上；独立文档不属于任何作品，
 * 所以这里用同一套模型选择、流式协议与计费记录，另外装配只包含文档本身的上下文。
 * 修改仍由用户确认后通过文档编辑器写回，PATCH /api/documents/[id] 会负责同步嵌入章节。
 */
import { randomUUID } from "node:crypto";
import { ApiError } from "@/lib/api-utils";
import { getDocument } from "@/lib/db/documents";
import { addAiLog, getSettings, recordAiTokens } from "@/lib/repo";
import { estimateTokens } from "@/lib/ui/cn";
import type { AiFeature, AiStreamEvent } from "@/lib/types";
import { companionStyleText, type CompanionStyle } from "@/lib/companion-style";
import { absorbUsage, contextTokens, resolveTarget, settleUsage, type UsageBox } from "./engine";
import { cleanSuggestion } from "./complete";
import { htmlToText, withLanguageDirective } from "./prompts";
import { streamCompletion, type AiMessage } from "./provider";

export const DOCUMENT_AI_MODES = ["chat", "continue", "expand", "polish", "deai", "diagnose", "plot", "outline"] as const;
export type DocumentAiMode = (typeof DOCUMENT_AI_MODES)[number];

export interface DocumentAiHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

export interface DocumentAiRunParams {
  documentId: string;
  mode?: DocumentAiMode;
  /** 用户这一轮的指令；快捷任务也用它携带本次任务说明。 */
  instruction: string;
  /** 编辑器里的当前文本，包含尚未经过自动保存的内容。 */
  documentText?: string;
  documentTitle?: string;
  selection?: string;
  history?: DocumentAiHistoryMessage[];
  locale?: "zh" | "en";
  signal?: AbortSignal;
}

const MODE_INSTRUCTIONS: Record<Exclude<DocumentAiMode, "chat">, string> = {
  continue: "请接着文档现有内容继续往下写。保持人称、时态、语气、节奏和事实一致，只输出新增的正文；不要重复已有内容，不要标题或解释。",
  expand: "请扩写作者选中的正文。保留原有事实、人物口吻和叙事视角，让场景、动作或心理更具体；只输出扩写后的替换文本，不要解释。",
  polish: "请润色作者选中的正文。保持原意、人物口吻和事实不变，让表达更准确、顺畅、有感染力；只输出润色后的替换文本，不要解释。",
  deai: "请改写作者选中的正文，去除 AI 腔调、套话、过度排比、对称句式和抽象总结。保留原意、人物口吻与事实，只输出改写后的替换文本，不要解释。",
  diagnose: "请诊断当前文档：指出节奏、冲突、人物动机、逻辑一致性、文风与可读性方面的具体问题，并给出可操作的修改建议。不要直接改写全文。",
  plot: "请依据当前文档，推演接下来三到五个可能的情节发展方向。每个方向说明核心冲突、关键转折、风险以及可以回收的伏笔；只输出规划，不要直接写正文。",
  outline: "请依据当前文档整理一份可执行的文章大纲，标出核心事件、信息推进和情节转折；只输出大纲，不要直接改写全文。",
};

const MODE_FEATURE: Record<DocumentAiMode, AiFeature> = {
  chat: "chat",
  continue: "continue",
  expand: "expand",
  polish: "polish",
  deai: "deai",
  diagnose: "diagnose",
  plot: "custom",
  outline: "outline-chapter",
};

const MAX_CONTEXT_CHARS = 24_000;
const MAX_SELECTION_CHARS = 16_000;

function clipDocument(text: string): string {
  const plain = text.replace(/\r\n/g, "\n").trim();
  if (plain.length <= MAX_CONTEXT_CHARS) return plain;
  const head = plain.slice(0, 6_000);
  const tail = plain.slice(-18_000);
  return `${head}\n\n[中间内容因长度限制已省略]\n\n${tail}`;
}

function buildUserMessage(params: DocumentAiRunParams, title: string, documentText: string): string {
  const mode = params.mode ?? "chat";
  const instruction = (params.instruction || "").trim() || (mode === "chat" ? "" : MODE_INSTRUCTIONS[mode]);
  const selection = (params.selection || "").trim().slice(0, MAX_SELECTION_CHARS);
  const labels = params.locale === "en"
    ? { title: "Document title", text: "Current document", selection: "Author's selection", task: "Task" }
    : { title: "文档标题", text: "当前文档正文", selection: "作者选中的文字", task: "任务" };
  const parts = [
    `${labels.title}：${title}`,
    `${labels.text}：\n${clipDocument(documentText) || (params.locale === "en" ? "(empty)" : "（空）")}`,
  ];
  if (selection) parts.push(`${labels.selection}：\n${selection}`);
  parts.push(`${labels.task}：${instruction}`);
  return parts.join("\n\n");
}

function systemPrompt(locale: "zh" | "en"): string {
  const body = locale === "en"
    ? [
        "You are the writing assistant for a standalone document in Clio. You receive the document title, an excerpt of its text, the author's selection (if any), and a task.",
        "Use only the document and the conversation as facts. Do not invent story details; say when something is unclear. Keep the narration's person, tense, tone, terminology, and established facts consistent.",
        "For continue, expand, polish, or de-AI requests, output only the prose that can be inserted or used as a replacement: no explanation, no Markdown fence, and no heading. For chat, diagnosis, plot, or outline requests, give clear and actionable prose.",
      ].join("\n")
    : [
        "你是「起笔 Clio」的独立文档写作助手。你会收到文档标题、正文（可能因长度省略中间部分）、作者选中的文字和本次任务。",
        "只依据文档与对话中的事实，不要编造未提供的设定；不确定时说明。始终保持原文的人称、时态、语气、术语和既有事实。",
        "凡是续写、扩写、润色、去 AI 味任务，只输出可以直接插入或替换的正文，不要解释，不要 Markdown 代码围栏或标题。对话、诊断、剧情推演和大纲任务则给出清晰、可执行的文字。",
      ].join("\n");
  return withLanguageDirective(body, locale);
}

function readHistory(history: DocumentAiHistoryMessage[] | undefined): AiMessage[] {
  if (!Array.isArray(history)) return [];
  return history
    .filter((item) => item && (item.role === "user" || item.role === "assistant") && typeof item.content === "string")
    .slice(-8)
    .map((item) => ({ role: item.role, content: item.content.slice(0, 20_000) }) as AiMessage);
}

/**
 * 流式文档写作任务。meta / delta / reasoning / done / error 与书稿 AI 使用同一套事件协议。
 */
export async function* runDocumentAiStream(params: DocumentAiRunParams): AsyncGenerator<AiStreamEvent> {
  const startedAt = Date.now();
  const document = getDocument(params.documentId);
  if (!document) throw new ApiError(params.locale === "en" ? "This document no longer exists." : "这篇文档已不存在。", 404);
  const mode: DocumentAiMode = DOCUMENT_AI_MODES.includes(params.mode as DocumentAiMode) ? (params.mode as DocumentAiMode) : "chat";
  const instruction = (params.instruction || "").trim();
  if (!instruction && mode === "chat") {
    throw new ApiError(params.locale === "en" ? "Write what you want AI to help with." : "请告诉 AI 你想让它帮你做什么。", 400);
  }
  if (["expand", "polish", "deai"].includes(mode) && !(params.selection || "").trim()) {
    throw new ApiError(params.locale === "en" ? "Select some text first." : "请先在正文中选中要处理的文字。", 400);
  }

  const settings = getSettings();
  const locale = params.locale === "en" ? "en" : "zh";
  const target = resolveTarget(["continue", "expand", "polish", "deai"].includes(mode) ? "prose" : "chat");
  const documentText = htmlToText(params.documentText ?? document.content ?? "");
  const title = (params.documentTitle || document.title || "").slice(0, 300);
  const messages: AiMessage[] = [
    { role: "system", content: systemPrompt(locale) },
    ...readHistory(params.history),
    { role: "user", content: buildUserMessage({ ...params, mode }, title, documentText) },
  ];
  const promptTokens = contextTokens(messages);
  const reported: UsageBox = { prompt: 0, completion: 0 };
  const maxTokens = settings.defaultContext.maxTokens > 0 ? settings.defaultContext.maxTokens : undefined;
  const runId = `document-${randomUUID()}`;
  let accumulated = "";

  yield { type: "meta", runId, feature: MODE_FEATURE[mode], provider: target.provider.name, model: target.model };
  try {
    for await (const chunk of streamCompletion({
      provider: target.provider,
      model: target.model,
      thinkingLevel: target.thinkingLevel,
      messages,
      temperature: ["continue", "expand", "polish", "deai"].includes(mode) ? 0.85 : 0.65,
      maxTokens,
      signal: params.signal,
    })) {
      if (absorbUsage(chunk, reported)) continue;
      if (chunk.type === "delta") {
        accumulated += chunk.text;
        yield { type: "delta", text: chunk.text };
      } else if (chunk.type === "reasoning") {
        yield { type: "reasoning", text: chunk.text };
      } else if (chunk.type === "done") {
        break;
      }
    }
    const usage = settleUsage(promptTokens, estimateTokens(accumulated), reported, Date.now() - startedAt);
    addAiLog({
      novelId: null,
      chapterId: null,
      feature: MODE_FEATURE[mode],
      provider: target.provider.name,
      model: target.model,
      promptTokens: usage.promptTokens,
      completionTokens: usage.completionTokens,
      latencyMs: usage.latencyMs,
      status: "ok",
      promptPreview: instruction.slice(0, 800),
      responsePreview: accumulated.slice(0, 800),
    });
    recordAiTokens(usage.totalTokens);
    yield { type: "done", usage };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addAiLog({
      novelId: null,
      chapterId: null,
      feature: MODE_FEATURE[mode],
      provider: target.provider.name,
      model: target.model,
      latencyMs: Date.now() - startedAt,
      status: "error",
      error: message.slice(0, 1000),
      promptPreview: instruction.slice(0, 800),
      responsePreview: accumulated.slice(0, 800),
    });
    throw error;
  }
}

export interface DocumentCompleteParams {
  documentId: string;
  tail: string;
  locale?: "zh" | "en";
  maxChars?: number;
  style?: CompanionStyle;
  customStyle?: string;
  signal?: AbortSignal;
}

/** 文档行内伴写：只把光标前的最近正文交给模型，返回一小段可直接贴出的续写。 */
export async function suggestDocumentCompletion(params: DocumentCompleteParams): Promise<{ text: string; provider: string; model: string }> {
  const startedAt = Date.now();
  const document = getDocument(params.documentId);
  if (!document) throw new ApiError(params.locale === "en" ? "This document no longer exists." : "这篇文档已不存在。", 404);
  const maxChars = Math.min(300, Math.max(20, Math.round(params.maxChars ?? 80)));
  const tail = (params.tail ?? "").slice(-4000);
  if (tail.trim().length < 12) throw new ApiError(params.locale === "en" ? "Not enough text yet." : "正文还太短，先写几个字。", 400);

  const locale = params.locale === "en" ? "en" : "zh";
  const target = resolveTarget("prose");
  const styleText = companionStyleText(params.style ?? "profile", params.customStyle ?? "", locale);
  const system = withLanguageDirective(locale === "en"
    ? [
        "You are the inline writing companion for a standalone document. The author paused mid-text; write the next beats that naturally follow the last line.",
        "Continue, do not expand: do not restate, summarize, or repeat what is already written. Output prose only, no explanation, no quotes, no headings; match person, tense, voice, and rhythm.",
        `Aim for about ${Math.max(20, Math.round(maxChars * 0.7))}–${maxChars} English words; stop at a line of dialogue or a complete beat.`,
        styleText,
      ].filter(Boolean).join("\n")
    : [
        "你是独立文档的行内写作伙伴。作者停笔了；顺着最后一句话往下写。",
        "是往下续，不是扩写：不要复述、概括或重复已写内容。只输出正文，不要解释、引号或标题；保持人称、时态、语气和节奏一致。",
        `约写 ${Math.max(20, Math.round(maxChars * 0.7))}–${maxChars} 字，写到一句台词或一个完整动作为止。`,
        styleText,
      ].filter(Boolean).join("\n"), locale);
  const messages: AiMessage[] = [
    { role: "system", content: system },
    { role: "user", content: `${locale === "en" ? "Text so far" : "已写正文"}：\n${tail}` },
  ];
  const promptTokens = contextTokens(messages);
  const reported: UsageBox = { prompt: 0, completion: 0 };
  let accumulated = "";
  const budget = Math.min(900, 240 + maxChars * 2);
  for await (const chunk of streamCompletion({
    provider: target.provider,
    model: target.model,
    thinkingLevel: "off",
    messages,
    temperature: 0.75,
    maxTokens: budget,
    signal: params.signal,
  })) {
    if (absorbUsage(chunk, reported)) continue;
    if (chunk.type === "delta") accumulated += chunk.text;
    else if (chunk.type === "done") break;
  }
  const text = cleanSuggestion(accumulated, maxChars);
  if (!text) throw new ApiError(locale === "en" ? "No suggestion this time." : "这次没有给出续写。", 502);
  const usage = settleUsage(promptTokens, estimateTokens(text), reported, Date.now() - startedAt);
  addAiLog({
    novelId: null,
    chapterId: null,
    feature: "continue",
    provider: target.provider.name,
    model: target.model,
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    latencyMs: usage.latencyMs,
    status: "ok",
    promptPreview: tail.slice(-400),
    responsePreview: text,
  });
  recordAiTokens(usage.totalTokens);
  return { text, provider: target.provider.name, model: target.model };
}
