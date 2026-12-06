import { ApiError } from "@/lib/api-utils";
import { addAiLog, recordAiTokens } from "@/lib/repo";
import type { AiFeature } from "@/lib/types";
import { absorbUsage, contextTokens, resolveTarget, settleUsage, type UsageBox } from "./engine";
import { estimateTokens } from "@/lib/ui/cn";
import { extractJson } from "./prompts";
import { streamCompletion, type AiMessage } from "./provider";
import { clioLog } from "@/lib/log";

export interface JsonTaskOptions {
  system: string;
  user: string;
  maxTokens?: number;
  feature?: AiFeature;
  novelId?: string | null;
  temperature?: number;
  signal?: AbortSignal;
}

const TRUNCATED_MESSAGE =
  "这次生成在模型的单次输出上限处被截断了：选中的素材太多，或结构太长。可以少选几条素材再生成，也可以分两次生成；如果经常遇到，到 设置 → 模型 调高「单次输出上限」。";

/** 一次性结构化任务：收齐流式输出后解析 JSON。截断但 JSON 完整时仍然采用；被截断且不完整时给出可操作的提示。 */
export async function runJsonTask(options: JsonTaskOptions): Promise<unknown> {
  const startedAt = Date.now();
  const target = resolveTarget("prose");
  const usage: UsageBox = { prompt: 0, completion: 0 };
  const budget = options.maxTokens ?? 2400;
  let accumulated = "";

  const messages: AiMessage[] = [
    { role: "system", content: options.system },
    { role: "user", content: options.user },
  ];

  /** 收一段完整回复；非推理模型优先，token 全花在正文上。 */
  const collect = async (thinkingLevel: typeof target.thinkingLevel | "off", budgetTokens: number): Promise<string> => {
    let text = "";
    for await (const chunk of streamCompletion({
      provider: target.provider,
      model: target.model,
      thinkingLevel,
      messages,
      temperature: options.temperature ?? 0.4,
      maxTokens: budgetTokens,
      signal: options.signal,
    })) {
      if (absorbUsage(chunk, usage)) continue;
      if (chunk.type === "delta") text += chunk.text;
      else if (chunk.type === "done") break;
    }
    return text;
  };

  const logFailure = (message: string) => {
    clioLog("error", "json-task", `${target.provider.name}/${target.model}：${message}`, { latencyMs: Date.now() - startedAt });
    addAiLog({
      novelId: options.novelId ?? null,
      feature: options.feature ?? "custom",
      provider: target.provider.name,
      model: target.model,
      latencyMs: Date.now() - startedAt,
      status: "error",
      error: message,
    });
  };

  let parsed: unknown = null;
  let lastError: unknown = null;
  const levels: Array<typeof target.thinkingLevel | "off"> = ["off", target.thinkingLevel];

  for (const level of levels) {
    const budgets = level === "off" ? [budget, budget * 2] : [budget];
    for (let index = 0; index < budgets.length; index += 1) {
      accumulated = "";
      try {
        accumulated = await collect(level, budgets[index]);
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : String(error);
        if (/长度限制|length limit|truncat/i.test(message)) {
          const salvaged = extractJson(accumulated);
          if (salvaged && typeof salvaged === "object") {
            clioLog("warn", "json-task", "输出被截断，但 JSON 已完整，直接采用", { latencyMs: Date.now() - startedAt });
            parsed = salvaged;
            lastError = null;
            break;
          }
          // 本地模型常把预算花在思考上：加一次更大的额度再试。
          if (index < budgets.length - 1) continue;
          logFailure(message);
          throw new ApiError(TRUNCATED_MESSAGE, 502, "truncated_json");
        }
        if (level === "off" && /thinking|reasoning|effort|思考/i.test(message)) break;
        logFailure(message);
        throw error;
      }
    }
    if (parsed !== null || lastError === null) break;
  }
  if (parsed === null && lastError !== null) {
    const message = lastError instanceof Error ? lastError.message : String(lastError);
    logFailure(message);
    throw lastError;
  }

  if (parsed === null) {
    const result = settleUsage(contextTokens(messages), estimateTokens(accumulated), usage, Date.now() - startedAt);
    recordAiTokens(result.totalTokens);
    addAiLog({
      novelId: options.novelId ?? null,
      feature: options.feature ?? "custom",
      provider: target.provider.name,
      model: target.model,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      latencyMs: Date.now() - startedAt,
      status: "ok",
      responsePreview: accumulated.slice(0, 400),
    });
    parsed = extractJson(accumulated);
  }

  if (!parsed || typeof parsed !== "object") {
    throw new ApiError("模型没有返回可用的结构化结果，请再试一次。", 502);
  }
  return parsed;
}
