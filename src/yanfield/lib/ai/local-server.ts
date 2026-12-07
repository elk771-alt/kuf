import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ProviderConfig } from "@/lib/types";
import { clioLog } from "@/lib/log";
import { setLocalContextLoader, setLocalServerStarter } from "./provider";

/**
 * 本地模型服务的自愈：LM Studio 开着但 API Server 没开时，Clio 的请求会在毫秒级失败。
 * 这里在首次连接失败后尝试用 LM Studio 自带的 lms CLI 拉起服务，并等端口就绪；
 * 调用方随后重试一次原请求。只对 LM Studio 生效，命令写死为 `lms server start`。
 */

const LM_STUDIO_DEFAULT = "http://127.0.0.1:1234/v1";

export function isLmStudioProvider(provider: ProviderConfig): boolean {
  const text = `${provider.name} ${provider.baseUrl ?? ""}`;
  return /lm\s*studio|lmstudio|:(?:1234)\b/i.test(text);
}

function modelsUrl(baseUrl: string): string {
  return `${baseUrl.trim().replace(/\/+$/, "")}/models`;
}

/** 探测 /v1/models 是否可用（LM Studio 只要服务开着就会应答，不要求模型已加载）。 */
export async function isLocalServerUp(baseUrl: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
  try {
    const response = await fetch(modelsUrl(baseUrl), {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function lmsBinary(): string | null {
  const candidate = path.join(os.homedir(), ".lmstudio", "bin", "lms");
  return existsSync(candidate) ? candidate : null;
}

let pending: Promise<boolean> | null = null;

/**
 * 确保 LM Studio 的本地 API 已就绪；返回 true 表示可以重试原请求。
 * 并发请求共用同一次启动，避免同时拉起多个 server。
 */
export async function ensureLmStudioServer(provider: ProviderConfig): Promise<boolean> {
  if (!isLmStudioProvider(provider)) return false;
  const baseUrl = provider.baseUrl?.trim() || LM_STUDIO_DEFAULT;
  if (await isLocalServerUp(baseUrl)) return true;
  if (pending) return pending;

  pending = (async () => {
    const bin = lmsBinary();
    if (!bin) {
      clioLog("warn", "ai", "LM Studio 本地服务未运行，且找不到 lms 命令，无法自动启动");
      return false;
    }
    clioLog("info", "ai", `LM Studio 本地服务未运行，尝试自动启动（${baseUrl}）`);
    const started = await new Promise<boolean>((resolve) => {
      const child = spawn(bin, ["server", "start"], { stdio: "ignore" });
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (value: boolean) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(value);
      };
      timer = setTimeout(() => {
        child.kill();
        finish(false);
      }, 10000);
      child.once("error", () => finish(false));
      child.once("exit", (code) => finish(code === 0));
    });
    if (!started) {
      clioLog("warn", "ai", "自动启动 LM Studio 服务失败（lms server start 未成功）");
      return false;
    }
    for (let attempt = 0; attempt < 24; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (await isLocalServerUp(baseUrl)) {
        clioLog("info", "ai", "LM Studio 本地服务已自动启动");
        return true;
      }
    }
    clioLog("warn", "ai", "LM Studio 本地服务启动后仍不可达");
    return false;
  })().finally(() => {
    pending = null;
  });
  return pending;
}

/** 由宿主入口调用一次：把自动启动挂到 provider 的连接失败重试上。 */
export function registerLocalServerAutoStart(): void {
  setLocalServerStarter((provider) => ensureLmStudioServer(provider));
  setLocalContextLoader((provider, model, neededTokens) => ensureLmStudioContext(provider, model, neededTokens));
}

/**
 * 读取 LM Studio 当前加载的上下文长度（/api/v0/models 的 loaded_context_length）。
 * 返回 null 表示模型未加载或该服务不支持这个接口；调用方应保守估计。
 */
export async function loadedContextWindow(provider: ProviderConfig, model: string): Promise<number | null> {
  if (!isLmStudioProvider(provider)) return null;
  const base = (provider.baseUrl?.trim() || LM_STUDIO_DEFAULT).replace(/\/+$/, "").replace(/\/v1$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const response = await fetch(`${base}/api/v0/models`, { signal: controller.signal, headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    const payload = (await response.json()) as { data?: unknown };
    const entries = Array.isArray(payload?.data) ? payload.data : [];
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const row = entry as Record<string, unknown>;
      if (row.id !== model) continue;
      const loaded = row.loaded_context_length;
      return typeof loaded === "number" && Number.isFinite(loaded) && loaded > 0 ? Math.round(loaded) : null;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 需要更大的上下文时，用 `lms load` 重新加载模型；上限 32k，避免把内存吃满。 */
export async function ensureLmStudioContext(provider: ProviderConfig, model: string, neededTokens: number): Promise<boolean> {
  if (!isLmStudioProvider(provider)) return false;
  const bin = lmsBinary();
  if (!bin) return false;
  const current = await loadedContextWindow(provider, model);
  if (current && current >= neededTokens) return true;
  const target = Math.min(32768, Math.max(16384, Math.ceil((neededTokens + 1024) / 4096) * 4096));
  clioLog("info", "ai", `LM Studio 上下文不足（${current ?? "未知"} < ${neededTokens}），按 ${target} 重新加载 ${model}`);
  // 同名模型已加载时，lms load 会生成 `:2` 副本而不是替换；先卸掉同名的所有实例。
  try {
    const listed = JSON.parse(execFileSync(bin, ["ps", "--json"], { encoding: "utf8", timeout: 5000 })) as Array<{ identifier?: unknown; modelKey?: unknown }>;
    for (const item of Array.isArray(listed) ? listed : []) {
      const identifier = typeof item.identifier === "string" ? item.identifier : "";
      if (!identifier) continue;
      if (identifier !== model && !identifier.startsWith(`${model}:`)) continue;
      try {
        execFileSync(bin, ["unload", identifier], { stdio: "ignore", timeout: 15000 });
      } catch {
        /* 已经被卸载 */
      }
    }
  } catch {
    try {
      execFileSync(bin, ["unload", model], { stdio: "ignore", timeout: 15000 });
    } catch {
      /* ignore */
    }
  }
  const loaded = await new Promise<boolean>((resolve) => {
    const child = spawn(bin, ["load", model, "-c", String(target), "-y"], { stdio: "ignore" });
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(value);
    };
    timer = setTimeout(() => {
      child.kill();
      finish(false);
    }, 120000);
    child.once("error", () => finish(false));
    child.once("exit", (code) => finish(code === 0));
  });
  if (!loaded) {
    clioLog("warn", "ai", "重新加载 LM Studio 模型失败");
    return false;
  }
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const window = await loadedContextWindow(provider, model);
    if (window && window >= neededTokens) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}
