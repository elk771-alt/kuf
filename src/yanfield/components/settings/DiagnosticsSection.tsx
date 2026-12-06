"use client";

import * as React from "react";
import { Button, Card, EmptyState, Skeleton, useToast } from "@/components/ui/kit";
import { apiGet } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";

interface LogEntry {
  at: string;
  level: "info" | "warn" | "error";
  scope: string;
  message: string;
  data?: unknown;
}

interface LogsResponse {
  entries: LogEntry[];
  file: string;
}

const LEVEL_CLASS: Record<LogEntry["level"], string> = {
  info: "text-ink-3",
  warn: "text-gold",
  error: "text-danger",
};

function formatClock(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** 运行日志：给作者看、也方便直接复制给开发者定位问题。 */
export function DiagnosticsSection() {
  const tr = useT();
  const { toast } = useToast();
  const [data, setData] = React.useState<LogsResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [errorsOnly, setErrorsOnly] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      setData(await apiGet<LogsResponse>("/api/diagnostics/logs?limit=300"));
    } catch (error) {
      toast({ title: tr("读取日志失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setLoading(false);
    }
  }, [tr, toast]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const entries = React.useMemo(
    () => (data?.entries ?? []).filter((entry) => (errorsOnly ? entry.level === "error" : true)).slice().reverse(),
    [data, errorsOnly],
  );
  const errorCount = (data?.entries ?? []).filter((entry) => entry.level === "error").length;

  const copy = async (text: string, title: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title, tone: "success" });
    } catch {
      toast({ title: tr("复制失败，可以手动选中"), tone: "error" });
    }
  };

  const raw = entries
    .map((entry) => `${entry.at} [${entry.level}] ${entry.scope} ${entry.message}${entry.data === undefined ? "" : ` ${JSON.stringify(entry.data)}`}`)
    .join("\n");

  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-ink">{tr("运行日志")}</div>
            <p className="mt-1 text-[12px] leading-5 text-ink-3">
              {tr("AI 调用、模型报错和接口失败都记在这里。遇到问题复制最近几条给开发者即可。")}
            </p>
            <p className="mt-2 break-all font-mono text-[11px] text-ink-4">{data?.file ?? "…"}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="secondary" onClick={() => void copy(raw, tr("已复制当前日志"))} disabled={!entries.length}>
              {tr("复制")}
            </Button>
            <Button variant="secondary" onClick={() => void load()} disabled={loading}>
              {tr("刷新")}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <button
            type="button"
            onClick={() => setErrorsOnly((prev) => !prev)}
            className={cn(
              "rounded-md border px-2 py-1 transition-colors",
              errorsOnly ? "border-danger/40 bg-danger/10 text-danger" : "border-line text-ink-3 hover:text-ink",
            )}
            aria-pressed={errorsOnly}
          >
            {tr("只看错误")}{errorCount ? ` · ${errorCount}` : ""}
          </button>
          <span className="text-ink-4">{tr("共 {count} 条", { count: entries.length })}</span>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {loading ? (
          <div className="space-y-2 p-4">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : entries.length === 0 ? (
          <EmptyState title={tr("还没有日志")} description={tr("产生一次 AI 调用或接口错误后，这里会出现记录。")} />
        ) : (
          <div className="max-h-[420px] overflow-auto">
            <ul className="divide-y divide-line">
              {entries.map((entry, index) => (
                <li key={`${entry.at}-${index}`} className="px-4 py-2 font-mono text-[11px] leading-5">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="shrink-0 text-ink-4">{formatClock(entry.at)}</span>
                    <span className={cn("shrink-0 uppercase", LEVEL_CLASS[entry.level])}>{entry.level}</span>
                    <span className="shrink-0 text-ink-4">{entry.scope}</span>
                    <span className="min-w-0 flex-1 break-words text-ink-2">{entry.message}</span>
                  </div>
                  {entry.data === undefined ? null : (
                    <div className="mt-1 break-all text-ink-4">{JSON.stringify(entry.data)}</div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </div>
  );
}
