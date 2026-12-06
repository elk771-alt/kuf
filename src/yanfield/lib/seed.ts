/**
 * 首次启动引导：内置提示词预设、演示 Provider、示例作品
 * 幂等：多次调用不会重复插入；内置提示词与代码不一致时会同步。
 */
import { getHarnessBridge } from "./ai/harness-bridge";
import { get } from "./db";
import { BUILTIN_PRESETS, getProviderPreset } from "./defaults";
import * as repo from "./repo";
import type { AppSettings, ProviderConfig } from "./types";
import { DEFAULT_APP_SETTINGS } from "./types";

let ready = false;
let initializing: Promise<void> | undefined;

export function isReady(): boolean {
  return ready;
}

export async function ensureReady(): Promise<void> {
  if (ready) return;
  initializing ??= initialize().catch((error) => {
    initializing = undefined;
    throw error;
  });
  await initializing;
}

async function initialize(): Promise<void> {
  const firstRun = !get("SELECT 1 FROM app_settings WHERE key = 'app'");
  repo.ensureBuiltinPresets(BUILTIN_PRESETS);
  ensureDefaultSettings();
  ensureDemoProvider();
  ensureEnvProviders();
  await ensureHarnessProvider();
  if (firstRun) cleanupLegacyDemos();
  ready = true;
}

export function ensureDefaultSettings(): AppSettings {
  const current = repo.getSettings();
  if (JSON.stringify(current) !== JSON.stringify(DEFAULT_APP_SETTINGS)) {
    return repo.saveSettings({});
  }
  return current;
}

export function ensureDemoProvider(): ProviderConfig {
  const existing = repo.listProviders();
  if (existing.length > 0) {
    if (!repo.getSettings().models.chat.providerId) {
      const first = existing.find((p) => p.enabled) ?? existing[0];
      repo.saveSettings({
        models: {
          chat: { providerId: first.id, model: first.models[0]?.id ?? "" },
          prose: { providerId: first.id, model: first.models[0]?.id ?? "" },
        },
      });
    }
    return existing[0];
  }
  const provider = repo.createProvider({
    name: "离线演示模式",
    kind: "demo",
    baseUrl: "",
    apiKey: "",
    models: [
      { id: "yanfield-demo", label: "起笔演示模型（离线，无需 Key）" },
      { id: "yanfield-demo-prose", label: "起笔演示模型 · 正文" },
    ],
    enabled: true,
  });
  repo.saveSettings({
    models: {
      chat: { providerId: provider.id, model: "yanfield-demo" },
      prose: { providerId: provider.id, model: "yanfield-demo-prose" },
    },
  });
  return provider;
}

/** 按环境变量自动创建真实模型服务（Docker / 自托管一键接上 DeepSeek） */
export function ensureEnvProviders(): ProviderConfig[] {
  const created: ProviderConfig[] = [];
  const existing = repo.listProviders();
  const order = ["deepseek"];

  const readEnv = (keys: string[]): string => {
    for (const key of keys) {
      const value = process.env[key];
      if (value && value.trim()) return value.trim();
    }
    return "";
  };

  for (const presetKey of order) {
    const preset = getProviderPreset(presetKey);
    if (!preset) continue;
    const apiKey = readEnv(preset.envKeys);
    if (!apiKey) continue;
    if (existing.some((provider) => provider.name === preset.name)) continue;
    created.push(
      repo.createProvider({
        name: preset.name,
        kind: preset.kind,
        baseUrl: preset.baseUrl,
        apiKey,
        models: [],
        enabled: true,
      }),
    );
  }

  if (created.length === 0) return created;

  // 如果当前模型还指向演示模式（或未设置），自动切到刚创建的真实服务
  const settings = repo.getSettings();
  const current = settings.models.chat.providerId
    ? repo.listProviders().find((provider) => provider.id === settings.models.chat.providerId)
    : undefined;
  if (!current || current.kind === "demo") {
    const first = created[0];
    const chatModel = first.models[0]?.id ?? "";
    repo.saveSettings({
      models: {
        chat: { providerId: first.id, model: chatModel },
        prose: { providerId: first.id, model: chatModel },
      },
    });
  }
  return created;
}

/** DSH 插件里优先使用 Harness 已经配好的模型。已有官方 Key 服务时不抢默认值。 */
export async function ensureHarnessProvider(): Promise<ProviderConfig | undefined> {
  if (process.env.CLIO_IN_DSH !== "1") return undefined;
  const bridge = getHarnessBridge();
  const model = bridge?.defaultModel() || "deepseek-flash";
  let provider = repo.listProviders().find((item) => item.kind === "harness");
  if (!provider) {
    const route = await bridge?.preferredProviderRoute?.() ?? bridge?.providerRoute() ?? "deepseek";
    const discovered = await bridge?.discoverModels(route).catch(() => []) ?? [];
    const models = discovered.length ? discovered : [{ id: model, label: model }];
    provider = repo.createProvider({
      name: "DeepSeek Harness",
      kind: "harness",
      baseUrl: `harness:${route}`,
      apiKey: "",
      models,
      enabled: true,
    });
  }
  const settings = repo.getSettings();
  const current = settings.models.chat.providerId
    ? repo.listProviders().find((item) => item.id === settings.models.chat.providerId)
    : undefined;
  if (!current || current.kind === "demo" || !settings.models.chat.model) {
    const defaultModel = provider.models.find((item) => item.id === model)?.id ?? provider.models[0]?.id ?? model;
    repo.saveSettings({
      models: {
        chat: { providerId: provider.id, model: defaultModel },
        prose: { providerId: provider.id, model: defaultModel },
      },
    });
  }
  return provider;
}

/** 旧版本内置过示例书（《潮信》《长夜行》《故事》节选）。升级时清掉，书架只保留用户自己的作品。 */
function cleanupLegacyDemos(): void {
  for (const novel of repo.listNovels()) {
    const legacy =
      novel.author === "起笔示例" ||
      novel.title === "长夜行" ||
      novel.title === "潮信" ||
      ((novel.tags ?? []).includes("节选") && novel.title.startsWith("故事：材质"));
    if (legacy) repo.deleteNovel(novel.id);
  }
}
