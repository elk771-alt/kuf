import type { AiStreamEvent } from "@/lib/types";
import { clioLog } from "@/lib/log";

let activeStreams = 0;

export function hasActiveAiStreams(): boolean {
  return activeStreams > 0;
}

/**
 * 把事件异步生成器包装成 SSE Response（默认 AiStreamEvent，素材检索用同一套协议）。
 * 客户端断开会 abort 生成器，从而取消上游模型请求。
 */
export function sseResponse<T = AiStreamEvent>(run: (signal: AbortSignal) => AsyncGenerator<T>): Response {
  const encoder = new TextEncoder();
  const controllerRef = new AbortController();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      activeStreams++;
      const send = (event: T) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      try {
        for await (const event of run(controllerRef.signal)) send(event);
      } catch (error) {
        const message = error instanceof Error ? error.message : "生成失败";
        clioLog("error", "ai-stream", message);
        send({ type: "error", message, code: "server" } as T);
      } finally {
        activeStreams--;
        try {
          controller.close();
        } catch {
          /* 已关闭 */
        }
      }
    },
    cancel() {
      controllerRef.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

export function linkedSignal(request: Request, fallback: AbortSignal): AbortSignal {
  const anySignal = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
  if (typeof anySignal === "function") return anySignal([request.signal, fallback]);
  return fallback;
}
