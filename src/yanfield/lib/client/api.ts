/**
 * 客户端数据访问封装：所有页面/组件统一走这里，便于统一错误处理与刷新策略。
 * 仅浏览器环境可用（useApi 依赖 React hooks）。
 */
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CodexItem, CodexTurn } from "@/lib/ai/codex";
import type { AiChatRequest, AiStreamEvent, AiTaskRequest } from "@/lib/types";
import { getClioLocale, t } from "@/lib/i18n/core";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** 插件把接口挂在 Harness 的 /yanfield 前缀下。独立起笔仍是 /api。 */
export function apiUrl(url: string): string {
  if (url.startsWith("/clio/") || url === "/clio") return url;
  if (url.startsWith("/api/") || url === "/api") return `/clio${url}`;
  return url;
}

export async function parseResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const serverError = data && typeof data === "object" && data !== null && "error" in data ? String((data as { error: unknown }).error) : "";
    const message = serverError ? t(serverError) : t("请求失败（{status}）", { status: res.status });
    throw new ApiError(message, res.status);
  }
  return data as T;
}

export async function apiGet<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(url), { ...init, headers: { ...(init?.headers ?? {}) }, cache: "no-store" });
  return parseResponse<T>(res);
}

export async function apiSend<T>(
  url: string,
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  body?: unknown,
): Promise<T> {
  const res = await fetch(apiUrl(url), {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return parseResponse<T>(res);
}

export const apiPost = <T>(url: string, body?: unknown) => apiSend<T>(url, "POST", body);
export const apiPatch = <T>(url: string, body?: unknown) => apiSend<T>(url, "PATCH", body);
export const apiPut = <T>(url: string, body?: unknown) => apiSend<T>(url, "PUT", body);
export const apiDelete = <T = { ok: true }>(url: string, body?: unknown) => apiSend<T>(url, "DELETE", body);

export interface UseApiState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
  setData: (updater: T | ((prev: T | undefined) => T)) => void;
}

/** 简单的 GET 数据 hook：url 变化自动重取；refresh 手动重取 */
export function useApi<T>(url: string | null, deps: unknown[] = []): UseApiState<T> {
  const [data, setDataState] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(url));
  const alive = useRef(true);
  const version = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!url) {
      setDataState(undefined);
      setLoading(false);
      return;
    }
    const ticket = ++version.current;
    setLoading(true);
    try {
      const result = await apiGet<T>(url);
      if (alive.current && ticket === version.current) {
        setDataState(result);
        setError(null);
      }
    } catch (err) {
      if (alive.current && ticket === version.current) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (alive.current && ticket === version.current) setLoading(false);
    }
  }, [url]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, ...deps]);

  const setData = useCallback((updater: T | ((prev: T | undefined) => T)) => {
    setDataState((prev) => (typeof updater === "function" ? (updater as (p: T | undefined) => T)(prev) : updater));
  }, []);

  return { data, error, loading, refresh: load, setData };
}

/* ============================== AI 流式请求 ============================== */

export interface StreamHandlers<T = AiStreamEvent> {
  onEvent: (event: T) => void;
  signal?: AbortSignal;
}

async function consumeSse<T = AiStreamEvent>(res: Response, handlers: StreamHandlers<T>): Promise<void> {
  if (!res.ok) {
    let message = t("AI 请求失败（{status}）", { status: res.status });
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) message = t(data.error);
    } catch {
      /* ignore */
    }
    throw new ApiError(message, res.status);
  }
  if (!res.body) throw new ApiError(t("服务端没有返回流式响应"), 500);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let split = buffer.indexOf("\n\n");
    while (split >= 0) {
      const chunk = buffer.slice(0, split);
      buffer = buffer.slice(split + 2);
      for (const line of chunk.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          handlers.onEvent(JSON.parse(payload) as T);
        } catch {
          /* 忽略无法解析的心跳行 */
        }
      }
      split = buffer.indexOf("\n\n");
    }
  }
}

export function streamAiChat(req: AiChatRequest, handlers: StreamHandlers): Promise<void> {
  return fetch(apiUrl("/api/ai/chat"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...req, locale: getClioLocale() }),
    signal: handlers.signal,
  }).then((res) => consumeSse(res, handlers));
}

export function streamAiAgent(req: import("@/lib/ai/agent/types").AgentRequest, handlers: StreamHandlers): Promise<void> {
  return fetch(apiUrl("/api/ai/agent"), {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({ ...req, locale: getClioLocale() }),signal:handlers.signal}).then(res=>consumeSse(res,handlers));
}

export function streamAiCodex(
  req: { novelId: string; message: string; history?: CodexTurn[]; draft?: CodexItem[]; contextText?: string },
  handlers: StreamHandlers,
): Promise<void> {
  return fetch(apiUrl("/api/ai/codex"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
    signal: handlers.signal,
  }).then((res) => consumeSse(res, handlers));
}

export function streamAiTask(req: AiTaskRequest, handlers: StreamHandlers): Promise<void> {
  return fetch(apiUrl("/api/ai/task"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...req, locale: getClioLocale() }),
    signal: handlers.signal,
  }).then((res) => consumeSse(res, handlers));
}

/** 独立文档的 AI 协作：对话与快捷任务都以文档正文为上下文，返回同样的 SSE 事件。 */
export interface DocumentAiRequest {
  mode?: "chat" | "continue" | "expand" | "polish" | "deai" | "diagnose" | "plot" | "outline";
  instruction: string;
  documentText?: string;
  documentTitle?: string;
  selection?: string;
  history?: { role: "user" | "assistant"; content: string }[];
}

export function streamDocumentAi(documentId: string, req: DocumentAiRequest, handlers: StreamHandlers): Promise<void> {
  return fetch(apiUrl(`/api/documents/${encodeURIComponent(documentId)}/ai`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...req, locale: getClioLocale() }),
    signal: handlers.signal,
  }).then((res) => consumeSse(res, handlers));
}

/** 独立文档的行内伴写：非流式返回一段可直接插入的续写。 */
export async function requestDocumentCompletion(
  documentId: string,
  req: { tail: string; maxChars?: number; style?: string; customStyle?: string },
  signal?: AbortSignal,
): Promise<CompletionResult> {
  const res = await fetch(apiUrl(`/api/documents/${encodeURIComponent(documentId)}/ai/complete`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...req, locale: getClioLocale() }),
    signal,
  });
  const data = await parseResponse<{ text?: unknown; provider?: unknown; model?: unknown }>(res);
  return {
    text: typeof data?.text === "string" ? data.text.trim() : "",
    provider: typeof data?.provider === "string" ? data.provider : "",
    model: typeof data?.model === "string" ? data.model : "",
  };
}

/** 伴写：按资料与指令生成正文（SSE：meta / delta / done） */
export function streamCompose(
  req: {
    novelId: string;
    chapterId?: string | null;
    instruction: string;
    selection?: string;
    extraText?: string;
    knowledgeIds?: string[];
    materials?: { outline?: boolean; cards?: boolean; archives?: boolean; style?: boolean; previous?: boolean };
  },
  handlers: StreamHandlers,
): Promise<void> {
  return fetch(apiUrl("/api/ai/compose"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...req, locale: getClioLocale() }),
    signal: handlers.signal,
  }).then((res) => consumeSse(res, handlers));
}

/** 伴写：把光标前正文交给模型，返回一小段可直接贴出的续写 */
export interface CompletionResult {
  text: string;
  provider: string;
  model: string;
}

export async function requestCompletion(
  req: {
    novelId: string;
    chapterId?: string | null;
    tail: string;
    maxChars?: number;
    style?: string;
    customStyle?: string;
  },
  signal?: AbortSignal,
): Promise<CompletionResult> {
  const res = await fetch(apiUrl("/api/ai/complete"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...req, locale: getClioLocale() }),
    signal,
  });
  const data = await parseResponse<{ text?: unknown; provider?: unknown; model?: unknown }>(res);
  return {
    text: typeof data?.text === "string" ? data.text.trim() : "",
    provider: typeof data?.provider === "string" ? data.provider : "",
    model: typeof data?.model === "string" ? data.model : "",
  };
}

/** 文风档案：把写作样本交给模型析出守则（style-analysis 事件） */
export function streamStyleAnalyze(req: { name: string; sampleText: string }, handlers: StreamHandlers): Promise<void> {
  return fetch(apiUrl("/api/ai/style/analyze"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...req, locale: getClioLocale() }),
    signal: handlers.signal,
  }).then((res) => consumeSse(res, handlers));
}

/** 全网搜集素材：同一条 SSE 协议，事件类型见 MaterialSearchEvent。 */
export function streamMaterialSearch(
  novelId: string,
  req: { query: string; target?: number; categories?: string[] },
  handlers: StreamHandlers<import("@/lib/types").MaterialSearchEvent>,
): Promise<void> {
  return fetch(apiUrl(`/api/novels/${novelId}/material-search`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
    signal: handlers.signal,
  }).then((res) => consumeSse(res, handlers));
}

/* ============================== 全局刷新事件 ============================== */

export const DATA_CHANGED_EVENT = "clio:data-changed";
export const BACKUP_RESTORED_EVENT = "clio:backup-restored";

export function notifyBackupRestored(): void {
  window.dispatchEvent(new Event(BACKUP_RESTORED_EVENT));
  try {
    window.localStorage.setItem(BACKUP_RESTORED_EVENT, String(Date.now()));
  } catch {
    /* The current Clio panel still reloads if storage is disabled. */
  }
}

/** 数据变更后广播，页面可监听刷新 */
export function notifyDataChanged(topic?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { topic, at: Date.now() } }));
}

/** 监听数据变更事件 */
export function useDataChanged(handler: () => void, topics?: string[]): void {
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ topic?: string }>).detail;
      if (!topics || !detail?.topic || topics.includes(detail.topic)) handler();
    };
    window.addEventListener(DATA_CHANGED_EVENT, listener);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, listener);
  }, [handler, topics]);
}
