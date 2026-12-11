"use client";

import * as React from "react";
import { FilePlus2, Globe, Layers, PenLine, Search, Trash2, Upload } from "lucide-react";
import { Button, ConfirmDialog, IconButton, Input, Skeleton, useToast } from "@/components/ui/kit";
import { MaterialComposerDialog, type ComposerMode } from "./MaterialComposerDialog";
import { apiDelete, apiPost, notifyDataChanged, useApi, useDataChanged } from "@/lib/client/api";
import type { Material } from "@/lib/types";
import { cn, formatRelativeTime, formatWords } from "@/lib/ui/cn";
import { useT } from "@/lib/i18n";
import { navigate } from "next/navigation";

interface MaterialPoolPanelProps {
  novelId: string;
  activeMaterialId: string | null;
  onSelect: (materialId: string) => void;
}

interface MaterialListResponse {
  items: Material[];
}

/** 左栏「素材池」：一篇文章就是一条素材，画布节点和章节联动块都指向它。 */
export function MaterialPoolPanel({ novelId, activeMaterialId, onSelect }: MaterialPoolPanelProps) {
  const tr = useT();
  const { toast } = useToast();
  const api = useApi<MaterialListResponse>(`/api/novels/${novelId}/materials`);
  const [query, setQuery] = React.useState("");
  const [composerOpen, setComposerOpen] = React.useState(false);
  const [composerMode, setComposerMode] = React.useState<ComposerMode>("draft");
  const [deleting, setDeleting] = React.useState<Material | null>(null);
  const [deleteLoading, setDeleteLoading] = React.useState(false);

  useDataChanged(() => void api.refresh(), ["materials"]);
  useDataChanged(() => void api.refresh(), ["graph"]);

  const items = api.data?.items ?? [];
  const keyword = query.trim().toLowerCase();
  const visible = React.useMemo(
    () =>
      keyword
        ? items.filter((item) =>
            `${item.title}\n${item.summary}`.toLowerCase().includes(keyword),
          )
        : items,
    [items, keyword],
  );

  const openComposer = (mode: ComposerMode) => {
    setComposerMode(mode);
    setComposerOpen(true);
  };

  const handleCreated = async (material: Material) => {
    await api.refresh();
    onSelect(material.id);
  };

  const remove = async () => {
    if (!deleting) return;
    setDeleteLoading(true);
    try {
      await apiDelete(`/api/materials/${deleting.id}`);
      notifyDataChanged("materials");
      notifyDataChanged("graph");
      toast({ title: tr("素材已删除"), tone: "success" });
      if (deleting.id === activeMaterialId) onSelect("");
      setDeleting(null);
      await api.refresh();
    } catch (cause) {
      toast({ title: cause instanceof Error ? cause.message : tr("删除素材失败，请稍后再试。"), tone: "error" });
    } finally {
      setDeleteLoading(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col">
      <div className="shrink-0 space-y-2 border-b border-line px-2.5 py-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-4" aria-hidden />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={tr("搜索素材")}
            aria-label={tr("搜索素材")}
            className="h-8 pl-7 text-[12px]"
          />
        </div>
        <Button size="sm" variant="secondary" className="w-full" onClick={() => navigate(`/gather/${novelId}`)}>
          <Globe className="size-3.5" />
          {tr("网络获取素材")}
        </Button>
        <Button size="sm" variant="primary" className="w-full" onClick={() => openComposer("draft")}>
          <PenLine className="size-3.5" />
          {tr("起草一篇素材")}
        </Button>
        <div className="grid grid-cols-2 gap-1.5">
          <Button size="sm" variant="secondary" onClick={() => openComposer("write")}>
            <FilePlus2 className="size-3.5" />
            {tr("空白素材")}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => openComposer("import")}>
            <Upload className="size-3.5" />
            {tr("导入文档")}
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-2">
        {api.loading && !api.data ? (
          <div className="space-y-2 px-1">
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-16 w-full rounded-md" />
            ))}
          </div>
        ) : api.error ? (
          <div className="space-y-2 px-2 py-6 text-center text-[12px] text-ink-4">
            <p>{tr("素材加载失败：{error}", { error: api.error })}</p>
            <button type="button" className="text-accent" onClick={() => void api.refresh()}>
              {tr("重新加载")}
            </button>
          </div>
        ) : visible.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-2 py-10 text-center text-[12px] text-ink-4">
            <Layers className="size-5 text-ink-4/70" aria-hidden />
            <p>{keyword ? tr("没有匹配的素材") : tr("素材池还是空的")}</p>
            {keyword ? null : <p className="text-[11px] text-ink-4/80">{tr("素材可以接入任意章节，改一处全书同步。")}</p>}
          </div>
        ) : (
          <ul className="space-y-1">
            {visible.map((item) => {
              const active = item.id === activeMaterialId;
              return (
                <li key={item.id} className="group relative">
                  <button
                    type="button"
                    onClick={() => onSelect(item.id)}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "w-full rounded-md border px-2.5 py-2 text-left transition-colors duration-150",
                      active
                        ? "border-accent/35 bg-accent-soft/60 text-ink"
                        : "border-transparent text-ink-2 hover:border-line hover:bg-surface-2/60",
                    )}
                  >
                    <span className="block truncate text-[12.5px] font-medium">{item.title || tr("未命名素材")}</span>
                    <span className="mt-0.5 block truncate text-[11px] text-ink-4">
                      {item.summary || tr("还没有正文")}
                    </span>
                    <span className="mt-1 flex items-center gap-2 text-[10.5px] tabular-nums text-ink-4">
                      <span>{tr("{count} 字", { count: formatWords(item.wordCount) })}</span>
                      <span aria-hidden>·</span>
                      <span>{formatRelativeTime(item.updatedAt)}</span>
                    </span>
                  </button>
                  <IconButton
                    label={tr("删除素材")}
                    onClick={(event) => {
                      event.stopPropagation();
                      setDeleting(item);
                    }}
                    className="absolute right-1.5 top-1.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    <Trash2 className="size-3.5" />
                  </IconButton>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <MaterialComposerDialog
        open={composerOpen}
        novelId={novelId}
        initialMode={composerMode}
        onClose={() => setComposerOpen(false)}
        onCreated={(material) => void handleCreated(material)}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        title={tr("删除这篇素材？")}
        description={tr("章节里的联动块会被移除，但章节自有文字不受影响。此操作无法撤销。")}
        confirmText={tr("删除素材")}
        danger
        loading={deleteLoading}
        onClose={() => setDeleting(null)}
        onConfirm={() => void remove()}
      />
    </div>
  );
}
