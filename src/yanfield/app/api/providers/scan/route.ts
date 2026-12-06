import { handle, ok } from "@/lib/api-utils";
import type { ModelOption } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/providers/scan
 * 探测本机常见的 OpenAI 兼容服务（Ollama 11434 / LM Studio 1234）。
 * 只读探测，不写库；客户端拿结果去填「本地模型」表单。
 */

const CANDIDATES: Array<{ name: string; baseUrl: string }> = [
  { name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" },
  { name: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1" },
];

async function probe(baseUrl: string): Promise<ModelOption[]> {
  const response = await fetch(`${baseUrl}/models`, {
    signal: AbortSignal.timeout(1800),
    headers: { Accept: "application/json" },
  });
  if (!response.ok) return [];
  const payload = (await response.json().catch(() => null)) as { data?: unknown } | null;
  const data = Array.isArray(payload?.data) ? payload.data : [];
  const models: ModelOption[] = [];
  const seen = new Set<string>();
  for (const entry of data) {
    const id = entry && typeof entry === "object" && typeof (entry as { id?: unknown }).id === "string"
      ? (entry as { id: string }).id
      : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({ id, label: id });
  }
  return models;
}

export const GET = handle(async () => {
  const items: Array<{ name: string; baseUrl: string; models: ModelOption[] }> = [];
  await Promise.all(
    CANDIDATES.map(async (candidate) => {
      try {
        const models = await probe(candidate.baseUrl);
        if (models.length) items.push({ ...candidate, models });
      } catch {
        /* 没启动或端口不通：跳过 */
      }
    }),
  );
  items.sort((a, b) => (a.name === "Ollama" ? -1 : b.name === "Ollama" ? 1 : 0));
  return ok({ items });
});
