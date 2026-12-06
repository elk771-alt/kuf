import { ApiError } from "@/lib/api-utils";
import { blockText } from "@/lib/blocks";
import { addAiLog, getChapter, getNovel, recordAiTokens } from "@/lib/repo";
import { knowledgeByIds } from "@/lib/db/knowledge";
import type { AiStreamEvent, ID } from "@/lib/types";
import { estimateTokens, uid } from "@/lib/ui/cn";
import { assembleContext } from "./context";
import {
  absorbUsage,
  contextTokens,
  errorCode,
  errorMessage,
  handleChunk,
  mergeContextConfig,
  resolveTarget,
  settleUsage,
  type UsageBox,
} from "./engine";
import { withLanguageDirective } from "./prompts";
import { streamCompletion, type AiMessage } from "./provider";

/** 伴写时可选带上的资料 */
export interface ComposeMaterials {
  /** 本书 / 卷大纲 */
  outline?: boolean;
  /** 角色、世界观、伏笔 */
  cards?: boolean;
  /** 故事档案（已发生的情节摘要） */
  archives?: boolean;
  /** 文风档案守则 */
  style?: boolean;
  /** 当前章已经写出的结尾 */
  previous?: boolean;
}

export interface ComposeParams {
  novelId: ID;
  chapterId?: ID | null;
  /** 作者这一句要它做什么 */
  instruction: string;
  /** 编辑器里选中的片段；存在时按「改写这段」处理 */
  selection?: string;
  /** 作者临时粘贴的素材，直接拼进上下文 */
  extraText?: string;
  /** 引用的知识库条目（跨作品） */
  knowledgeIds?: ID[];
  materials?: ComposeMaterials;
  locale: "zh" | "en";
  signal?: AbortSignal;
}

const CHAPTER_TAIL_CHARS = 1800;

function systemPrompt(locale: "zh" | "en"): string {
  const body =
    locale === "en"
      ? [
          "You are a writing companion sitting beside the author.",
          "Output prose only: no title, no explanation, no preamble, no summary, and never repeat the instruction or the material.",
          "Rules:",
          "1. Continue seamlessly from the tail of the current chapter; keep the person, tense, voice and rhythm; do not retell what already happened.",
          "2. Treat the material as established fact; do not contradict it or invent major new settings.",
          "3. Follow the style guide rules exactly.",
          "4. Default to 3-6 paragraphs, roughly 400-900 Chinese characters / 250-500 English words, unless the instruction says otherwise.",
          "5. Dialogue should sound natural; leave room between paragraphs; avoid closing summaries and moralizing endings.",
        ].join("\n")
      : [
          "你是一位坐在作者身边一起写的伴写伙伴。",
          "你只输出正文本身：不要标题、不要解释、不要开场白、不要总结，也不要复述指令或资料。",
          "规则：",
          "1. 紧接【当前章结尾】往下写，人称、时态、语气、节奏与上文一致；不重复已经写过的情节。",
          "2. 把【资料】当作既定事实，不推翻、不擅自新增重大设定。",
          "3. 严格遵守【文风档案】的写作守则。",
          "4. 默认写 3–6 个自然段、约 400–900 字；若【指令】对长度或形式另有要求，以指令为准。",
          "5. 对白自然，段落之间留出呼吸感；避免总结句、金句收束和鸡汤式结尾。",
        ].join("\n");
  return withLanguageDirective(body, locale);
}

function buildUserMessage(params: ComposeParams, contextText: string, chapterTail: string): string {
  const zh = params.locale === "zh";
  const lines: string[] = [];
  lines.push(zh ? "【资料】" : "[Material]");
  lines.push(contextText.trim() || (zh ? "（无）" : "(none)"));
  if (chapterTail.trim()) {
    lines.push("", zh ? "【当前章结尾】" : "[Tail of the current chapter]", chapterTail.trim());
  }
  if (params.selection?.trim()) {
    lines.push("", zh ? "【选中片段】" : "[Selected passage]", params.selection.trim());
  }
  if (params.extraText?.trim()) {
    lines.push("", zh ? "【作者提供的素材】" : "[Material supplied by the author]", params.extraText.trim());
  }
  lines.push("");
  lines.push(zh ? "【指令】" : "[Instruction]");
  const instruction = params.instruction.trim();
  if (params.selection?.trim()) {
    lines.push(
      zh
        ? `改写上面的【选中片段】，保留信息与情节，改进措辞、句式和节奏。${instruction ? `另外：${instruction}` : ""}`
        : `Rewrite the selected passage above. Keep its information and plot, improve the wording, sentences and rhythm.${instruction ? ` Also: ${instruction}` : ""}`,
    );
  } else {
    lines.push(instruction);
  }
  return lines.join("\n");
}

/**
 * 伴写：把「大纲 / 角色 / 档案 / 文风 / 本章上文 / 作者素材」装配成一段上下文，
 * 按作者的指令生成正文并流式回传。只产出文字，不写库；落字由编辑器决定。
 */
export async function* runCompose(params: ComposeParams): AsyncGenerator<AiStreamEvent> {
  const startedAt = Date.now();
  let target: ReturnType<typeof resolveTarget> | undefined;
  try {
    if (!getNovel(params.novelId)) throw new ApiError(params.locale === "en" ? "This book no longer exists." : "这部作品已不存在。", 404);
    const instruction = params.instruction.trim();
    if (!instruction && !params.selection?.trim()) {
      throw new ApiError(params.locale === "en" ? "Tell the companion what to write." : "先告诉伴写要写什么。", 400);
    }

    const materials = params.materials ?? {};
    const config = mergeContextConfig({
      includeNovelOutline: materials.outline ?? true,
      includeVolumeOutline: materials.outline ?? true,
      includeChapterBlueprint: false,
      includeChapterSummaries: materials.previous === false ? 0 : 2,
      chapterSummaryMode: "tail",
      includeArchives: materials.archives ?? true,
      includeCharacters: materials.cards ?? true,
      includeWorld: materials.cards ?? true,
      includeForeshadows: materials.cards ?? true,
      includeStyleGuide: materials.style ?? true,
      includeSelection: false,
      customInstruction: "",
      contextBudget: 6000,
    });
    const assembled = assembleContext({ novelId: params.novelId, chapterId: params.chapterId ?? null, config }).text;

    const knowledge = params.knowledgeIds?.length ? knowledgeByIds(params.knowledgeIds) : [];
    const knowledgeText = knowledge
      .map((entry) => `【知识】${entry.title}\n${entry.body.slice(0, 4000)}`)
      .join("\n\n");
    const contextText = [assembled, knowledgeText].filter((part) => part.trim()).join("\n\n");

    let chapterTail = "";
    if (params.chapterId && materials.previous !== false) {
      const chapter = getChapter(params.chapterId);
      if (chapter && chapter.novelId === params.novelId) {
        chapterTail = blockText(chapter.content).slice(-CHAPTER_TAIL_CHARS);
      }
    }

    target = resolveTarget("prose");
    yield { type: "meta", runId: uid("run"), feature: "continue", provider: target.provider.name, model: target.model };

    const messages: AiMessage[] = [
      { role: "system", content: systemPrompt(params.locale) },
      { role: "user", content: buildUserMessage(params, contextText, chapterTail) },
    ];
    const promptTokens = contextTokens(messages);
    const reported: UsageBox = { prompt: 0, completion: 0 };
    let accumulated = "";

    for await (const chunk of streamCompletion({
      provider: target.provider,
      model: target.model,
      thinkingLevel: target.thinkingLevel,
      messages,
      temperature: 0.85,
      maxTokens: 1800,
      signal: params.signal,
    })) {
      if (absorbUsage(chunk, reported)) continue;
      const handled = handleChunk(chunk, (text) => {
        accumulated += text;
      });
      if (handled) yield handled;
    }

    if (!accumulated.trim()) {
      throw new ApiError(params.locale === "en" ? "The model returned nothing. Try again." : "模型没有返回内容，请重试。", 502);
    }
    const usage = settleUsage(promptTokens, estimateTokens(accumulated), reported, Date.now() - startedAt);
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
      promptPreview: messages[1].content.slice(0, 600),
      responsePreview: accumulated.slice(0, 600),
    });
    recordAiTokens(usage.totalTokens);
    yield { type: "done", usage };
  } catch (error) {
    yield { type: "error", message: errorMessage(error), code: errorCode(error) };
    addAiLog({
      novelId: params.novelId,
      chapterId: params.chapterId ?? null,
      feature: "continue",
      provider: target?.provider.name ?? "",
      model: target?.model ?? "",
      latencyMs: Date.now() - startedAt,
      status: "error",
      error: errorMessage(error),
    });
  }
}
