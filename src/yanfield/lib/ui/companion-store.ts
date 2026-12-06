"use client";

import * as React from "react";
import { isCompanionStyle, type CompanionStyle } from "@/lib/companion-style";

/** 用户自己存的伴写风格预设。 */
export interface CompanionPreset {
  id: string;
  name: string;
  text: string;
}

/** 伴写偏好：上文范围、续写长度、停顿时间、风格。存在本机，不随书同步。 */
export interface CompanionSettings {
  /** 是否开启行内伴写 */
  enabled: boolean;
  /** 读光标前多少字来理解上下文 */
  contextChars: number;
  /** 一次续写最多多少字 */
  suggestionChars: number;
  /** 停笔多久后出现 */
  pauseMs: number;
  style: CompanionStyle;
  customStyle: string;
  /** 自定义风格的命名预设，最多 12 条 */
  presets: CompanionPreset[];
}

export const DEFAULT_COMPANION: CompanionSettings = {
  enabled: true,
  contextChars: 1200,
  suggestionChars: 80,
  pauseMs: 900,
  style: "profile",
  customStyle: "",
  presets: [],
};

const KEY = "clio:companion";
const listeners = new Set<() => void>();
let cache: CompanionSettings | null = null;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function normalizePresets(input: unknown): CompanionPreset[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((item): item is Partial<CompanionPreset> => Boolean(item) && typeof item === "object")
    .map((item, index) => ({
      id: typeof item.id === "string" && item.id ? item.id.slice(0, 40) : `preset-${index}`,
      name: typeof item.name === "string" ? item.name.trim().slice(0, 40) : "",
      text: typeof item.text === "string" ? item.text.trim().slice(0, 300) : "",
    }))
    .filter((item) => item.name && item.text)
    .slice(0, 12);
}

export function normalizeCompanion(input: Partial<CompanionSettings> | null | undefined): CompanionSettings {
  return {
    enabled: input?.enabled !== false,
    contextChars: clamp(input?.contextChars ?? DEFAULT_COMPANION.contextChars, 200, 8000),
    suggestionChars: clamp(input?.suggestionChars ?? DEFAULT_COMPANION.suggestionChars, 20, 300),
    pauseMs: clamp(input?.pauseMs ?? DEFAULT_COMPANION.pauseMs, 400, 3000),
    style: isCompanionStyle(input?.style) ? input.style : DEFAULT_COMPANION.style,
    customStyle: typeof input?.customStyle === "string" ? input.customStyle.slice(0, 300) : "",
    presets: normalizePresets(input?.presets),
  };
}

export function readCompanion(): CompanionSettings {
  if (typeof window === "undefined") return DEFAULT_COMPANION;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) return normalizeCompanion(JSON.parse(raw) as Partial<CompanionSettings>);
    // 兼容旧版单独存开的开关
    const legacy = window.localStorage.getItem("clio:editor:companion");
    return normalizeCompanion(legacy === null ? {} : { enabled: legacy === "true" });
  } catch {
    return DEFAULT_COMPANION;
  }
}

function snapshot(): CompanionSettings {
  if (!cache) cache = readCompanion();
  return cache;
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function saveCompanion(patch: Partial<CompanionSettings>): CompanionSettings {
  const next = normalizeCompanion({ ...snapshot(), ...patch });
  cache = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* 隐私模式写不进去：本次会话仍然生效 */
  }
  emit();
  return next;
}

export function useCompanionSettings(): CompanionSettings {
  return React.useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot,
    () => DEFAULT_COMPANION,
  );
}
