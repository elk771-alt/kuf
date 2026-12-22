"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileText, Plus, Trash2 } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { WorkspaceTabs } from "@/components/library/WorkspaceTabs";
import { Button, ConfirmDialog, IconButton, useToast } from "@/components/ui/kit";
import { apiDelete, apiPost, notifyDataChanged, useApi, useDataChanged } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { DocumentFile, DocumentListItem } from "@/lib/types";

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export default function DocumentsPage() {
  const tr = useT();
  const router = useRouter();
  const { toast } = useToast();
  const { data, error, loading, refresh } = useApi<{ items: DocumentListItem[] }>("/api/documents");
  const [creating, setCreating] = React.useState(false);
  const [deleting, setDeleting] = React.useState<DocumentListItem | null>(null);
  const [deleteBusy, setDeleteBusy] = React.useState(false);
  useDataChanged(refresh, ["documents"]);

  const documents = data?.items ?? [];
  const totalWords = documents.reduce((sum, item) => sum + item.wordCount, 0);
  const embedded = documents.filter((item) => item.embedCount > 0).length;

  const createDocument = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const document = await apiPost<DocumentFile>("/api/documents", {});
      notifyDataChanged("documents");
      router.push(`/documents/${document.id}`);
    } catch (cause) {
      toast({ title: tr("新建文档失败"), description: errorMessage(cause), tone: "error" });
      setCreating(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await apiDelete(`/api/documents/${deleting.id}`);
      notifyDataChanged("documents");
      toast({ title: tr("文档已删除"), description: tr("《{title}》已移除", { title: deleting.title }), tone: "success" });
      setDeleting(null);
      await refresh();
    } catch (cause) {
      toast({ title: tr("删除文档失败"), description: errorMessage(cause), tone: "error" });
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <AppShell active="documents">
      <div className="yf-library-body mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
        <WorkspaceTabs active="documents" />
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-3">Documents</p>
            <h1 className="mt-1.5 font-serif text-[26px] leading-tight text-ink sm:text-[30px]">{tr("我的文档")}</h1>
            <p className="mt-2 max-w-2xl text-[12.5px] leading-relaxed text-ink-3">
              {tr("独立保存的长文，也可以插入章节正文。嵌入后，修改文档会更新书，修改书里的段落也会写回文档。")}
            </p>
            {!error ? (
              <p className="mt-2 text-[12px] text-ink-4">
                {tr("共 {count} 篇 · {words} 字 · {embedded} 篇已嵌入章节", {
                  count: documents.length,
                  words: totalWords.toLocaleString(),
                  embedded,
                })}
              </p>
            ) : null}
          </div>
          <Button variant="primary" icon={<Plus className="size-4" />} loading={creating} onClick={() => void createDocument()}>
            {tr("新建文档")}
          </Button>
        </header>

        <div className="mt-6">
          {loading && !data ? (
            <div className="space-y-3">
              {[0, 1, 2].map((index) => (
                <div key={index} className="h-[112px] animate-pulse rounded-lg border border-line bg-surface-2/40" />
              ))}
            </div>
          ) : error ? (
            <div className="flex flex-col items-center gap-3 rounded-lg border border-line bg-surface px-6 py-12 text-center shadow-xs">
              <span className="flex size-10 items-center justify-center rounded-full bg-danger/10 text-danger">
                <FileText className="size-5" aria-hidden />
              </span>
              <h2 className="font-serif text-[18px] text-ink">{tr("文档没能打开")}</h2>
              <p className="max-w-md text-[12px] text-ink-3">{error}</p>
              <Button variant="secondary" onClick={() => void refresh()}>{tr("重试")}</Button>
            </div>
          ) : documents.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line bg-surface-2/20 px-6 py-16 text-center">
              <span className="flex size-12 items-center justify-center rounded-full bg-accent/10 text-accent">
                <FileText className="size-5" aria-hidden />
              </span>
              <h2 className="font-serif text-[18px] text-ink">{tr("还没有文档")}</h2>
              <p className="max-w-md text-[12px] leading-relaxed text-ink-3">
                {tr("先写一篇独立的文档。写到需要放进书里时，再插入章节；两边会保持同步。")}
              </p>
              <Button variant="primary" icon={<Plus className="size-4" />} loading={creating} onClick={() => void createDocument()}>
                {tr("新建文档")}
              </Button>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {documents.map((item) => (
                <article
                  key={item.id}
                  className="group relative flex min-h-[142px] flex-col rounded-lg border border-line bg-surface p-4 shadow-xs transition-colors hover:border-accent/40"
                >
                  <Link
                    href={`/documents/${item.id}`}
                    className="flex flex-1 flex-col rounded-sm pr-7 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    <div className="flex items-start gap-2">
                      <FileText className="mt-0.5 size-4 shrink-0 text-accent/80" aria-hidden />
                      <h2 className="line-clamp-2 font-serif text-[17px] leading-snug text-ink">{item.title}</h2>
                    </div>
                    <p className="mt-2 line-clamp-2 text-[12px] leading-relaxed text-ink-3">
                      {item.preview || tr("这篇文档还没有正文。")}
                    </p>
                    <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 text-[11px] text-ink-4">
                      <span>{tr("{words} 字", { words: item.wordCount.toLocaleString() })}</span>
                      <span>{tr("更新于 {date}", { date: new Date(item.updatedAt).toLocaleDateString() })}</span>
                      {item.embedCount > 0 ? (
                        <span className="rounded-full bg-accent/10 px-2 py-0.5 text-accent">
                          {tr("已嵌入 {count} 章", { count: item.embedCount })}
                        </span>
                      ) : (
                        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-ink-4">{tr("尚未嵌入")}</span>
                      )}
                    </div>
                  </Link>
                  <IconButton
                    label={tr("删除文档")}
                    size="sm"
                    className="absolute right-2.5 top-2.5 opacity-60 hover:opacity-100"
                    onClick={() => setDeleting(item)}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </IconButton>
                </article>
              ))}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleting)}
        title={tr("删除《{title}》？", { title: deleting?.title ?? "" })}
        description={
          deleting?.embedCount
            ? tr("这篇文档已插入 {count} 章。请先把章节正文里的联动块移除，再删除文档。", { count: deleting.embedCount })
            : tr("删除后无法恢复。只删除独立文档，不会动你的其他作品。")
        }
        confirmText={tr("删除文档")}
        danger
        loading={deleteBusy}
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleting(null)}
      />
    </AppShell>
  );
}
