"use client";

import * as React from "react";

/** 行内伴写的实时状态：给顶栏与正文区共用，避免只在小气泡里闪一下。 */
export type CompanionPhase = "off" | "waiting" | "loading" | "ready" | "error";

export interface CompanionStatus {
  phase: CompanionPhase;
  /** 最近一次成功的模型名 */
  model?: string;
  /** 错误原文（面向作者的提示） */
  message?: string;
  /** 出错后建议去的地方：settings 表示模型设置 */
  action?: "settings";
}

const DEFAULT_STATUS: CompanionStatus = { phase: "off" };

let current: CompanionStatus = DEFAULT_STATUS;
const listeners = new Set<() => void>();

function same(a: CompanionStatus, b: CompanionStatus): boolean {
  return a.phase === b.phase && a.model === b.model && a.message === b.message && a.action === b.action;
}

export function setCompanionStatus(next: CompanionStatus): void {
  if (same(current, next)) return;
  current = next;
  for (const listener of listeners) listener();
}

export function useCompanionStatus(): CompanionStatus {
  return React.useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => DEFAULT_STATUS,
  );
}
