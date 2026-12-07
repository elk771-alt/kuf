"use client";

import * as React from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/kit";
import { t } from "@/lib/i18n/core";

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** 兜底：任何页面渲染报错时给出可读信息，而不是整块面板空白。 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("[clio] page crashed", error, info.componentStack);
    void fetch("/clio/api/diagnostics/log", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        level: "error",
        scope: "page",
        message: `${error.name}: ${error.message}`,
        data: { stack: String(error.stack ?? "").slice(0, 1500), componentStack: String(info.componentStack ?? "").slice(0, 2000) },
      }),
    }).catch(() => undefined);
  }

  private reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="flex h-full min-h-64 flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-sm font-medium text-ink">{t("页面出错了")}</p>
        <p className="max-w-lg break-words text-[12px] leading-5 text-ink-3">{error.message}</p>
        <p className="max-w-lg text-[11.5px] leading-4 text-ink-4">
          {t("错误已记入运行日志（设置 → 运行日志），可以复制给维护者。")}
        </p>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={this.reset}>
            <RotateCcw className="size-3.5" />
            {t("重试")}
          </Button>
          <Button size="sm" onClick={() => window.location.reload()}>
            {t("刷新页面")}
          </Button>
        </div>
      </div>
    );
  }
}
