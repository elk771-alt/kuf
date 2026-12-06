"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ScanText } from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import { Badge, Button, Card, Skeleton } from "@/components/ui/kit";
import { useApi, useDataChanged } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import { formatWords } from "@/lib/ui/cn";
import type { ChapterSummary, ChapterStatus, Novel, Volume } from "@/lib/types";

interface TreeResponse {
  novel: Novel;
  volumes: (Volume & { chapters: ChapterSummary[] })[];
  looseChapters: ChapterSummary[];
}

const STATUS_LABEL: Record<ChapterStatus, string> = { draft: "草稿", revising: "修订中", done: "已完成" };

interface Issue {
  id: string;
  chapterId: string;
  chapterTitle: string;
  text: string;
}

/** 校对页：先做机器能做的检查，再把人送到要改的章。 */
export default function ReviewPage({ novelId }: { novelId: string }) {
  const tr = useT();
  const { data, refresh } = useApi<TreeResponse>(`/api/novels/${novelId}/tree?view=summary`);
  useDataChanged(refresh, ["chapters", "novels"]);

  const rows = React.useMemo(() => {
    if (!data) return [];
    return [
      ...data.volumes.flatMap((volume) => volume.chapters.map((chapter) => ({ volume: volume.title, chapter }))),
      ...data.looseChapters.map((chapter) => ({ volume: "", chapter })),
    ];
  }, [data]);

  const stats = React.useMemo(() => {
    const words = rows.reduce((total, row) => total + row.chapter.wordCount, 0);
    const done = rows.filter((row) => row.chapter.status === "done").length;
    const empty = rows.filter((row) => row.chapter.wordCount === 0).length;
    return { words, done, empty, total: rows.length };
  }, [rows]);

  const issues = React.useMemo(() => {
    const list: Issue[] = [];
    const seen = new Map<string, number>();
    for (const { chapter } of rows) {
      seen.set(chapter.title, (seen.get(chapter.title) ?? 0) + 1);
      if (chapter.wordCount === 0) {
        list.push({ id: `${chapter.id}-empty`, chapterId: chapter.id, chapterTitle: chapter.title, text: tr("这一章还是空的，先写一段再校对。") });
      } else if (chapter.wordCount > 8000) {
        list.push({ id: `${chapter.id}-long`, chapterId: chapter.id, chapterTitle: chapter.title, text: tr("这一章超过 8000 字，读起来会累，考虑拆成两章。") });
      }
    }
    for (const [title, count] of seen) {
      if (count > 1) list.push({ id: `dup-${title}`, chapterId: "", chapterTitle: title, text: tr("有 {count} 章同名，注意区分。", { count }) });
    }
    return list;
  }, [rows, tr]);

  if (!data) {
    return (
      <AppShell novelId={novelId} active="review">
        <div className="mx-auto w-full max-w-5xl space-y-4 px-4 py-6 md:px-8">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell novelId={novelId} active="review">
      <div className="mx-auto w-full max-w-5xl space-y-5 px-4 py-6 md:px-8">
        <header className="space-y-1">
          <h1 className="text-xl font-semibold text-ink">{tr("校对")}</h1>
          <p className="text-[13px] leading-6 text-ink-3">
            {tr("先看机器能查出来的问题，再逐章改。逐章校对时，AI 会按文风档案和当前设定给修改建议，逐条确认后再写入。")}
          </p>
        </header>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Card className="p-4">
            <p className="text-[11.5px] text-ink-3">{tr("总字数")}</p>
            <p className="mt-1 text-lg font-semibold text-ink">{formatWords(stats.words)}</p>
          </Card>
          <Card className="p-4">
            <p className="text-[11.5px] text-ink-3">{tr("章节")}</p>
            <p className="mt-1 text-lg font-semibold text-ink">{stats.total}</p>
          </Card>
          <Card className="p-4">
            <p className="text-[11.5px] text-ink-3">{tr("已完成")}</p>
            <p className="mt-1 text-lg font-semibold text-ink">{stats.done}</p>
          </Card>
          <Card className="p-4">
            <p className="text-[11.5px] text-ink-3">{tr("待处理")}</p>
            <p className="mt-1 text-lg font-semibold text-ink">{stats.empty + issues.length}</p>
          </Card>
        </div>

        <Card className="p-4">
          <div className="mb-3 flex items-center gap-2">
            <ScanText className="size-4 text-ink-3" />
            <h2 className="text-[13.5px] font-medium text-ink">{tr("检查结果")}</h2>
            <Badge tone={issues.length > 0 ? "warn" : "success"}>{issues.length > 0 ? tr("{count} 项", { count: issues.length }) : tr("没有明显问题")}</Badge>
          </div>
          {issues.length === 0 ? (
            <p className="flex items-center gap-2 text-[12.5px] text-ink-3">
              <CheckCircle2 className="size-4 text-success" />
              {tr("空章、超长章、重名章都没发现。剩下的靠人读。")}
            </p>
          ) : (
            <ul className="space-y-2">
              {issues.map((issue) => (
                <li key={issue.id} className="flex items-start gap-2 text-[12.5px] leading-5 text-ink-2">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" />
                  <span className="flex-1">{issue.text}</span>
                  {issue.chapterId ? (
                    <Link href={`/editor/${novelId}?chapterId=${issue.chapterId}`} className="shrink-0 text-accent hover:underline">
                      {tr("去改")}
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="overflow-hidden p-0">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-[13.5px] font-medium text-ink">{tr("逐章校对")}</h2>
            <span className="text-[11.5px] text-ink-3">{tr("打开章节后，用右侧 AI 面板的「润色」或「校对」")}</span>
          </div>
          <table className="w-full text-left text-[12.5px]">
            <thead className="bg-surface-2 text-ink-3">
              <tr>
                <th className="px-4 py-2 font-medium">{tr("章节")}</th>
                <th className="px-4 py-2 font-medium">{tr("所属卷")}</th>
                <th className="px-4 py-2 text-right font-medium">{tr("字数")}</th>
                <th className="px-4 py-2 font-medium">{tr("状态")}</th>
                <th className="px-4 py-2 text-right font-medium">{tr("操作")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ volume, chapter }) => (
                <tr key={chapter.id} className="border-t border-line/70">
                  <td className="px-4 py-2 text-ink">{chapter.title}</td>
                  <td className="px-4 py-2 text-ink-3">{volume || "—"}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-ink-2">{formatWords(chapter.wordCount)}</td>
                  <td className="px-4 py-2">
                    <span className="text-ink-3">{tr(STATUS_LABEL[chapter.status])}</span>
                  </td>
                  <td className="px-4 py-2 text-right">
                    <Link href={`/editor/${novelId}?chapterId=${chapter.id}`}>
                      <Button size="sm" variant="ghost">{tr("打开")}</Button>
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </AppShell>
  );
}
