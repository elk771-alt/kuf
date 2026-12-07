"use client";

import * as React from "react";
import { History } from "lucide-react";
import { Button, ConfirmDialog, Dialog, EmptyState, Input, Spinner, useToast } from "@/components/ui/kit";
import { apiPost, notifyDataChanged, useApi } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import { formatDateTime } from "@/lib/ui/cn";

interface BookVersion {
  id: string;
  label: string;
  at: string;
  chapters: number;
  words: number;
}

export function VersionsDialog({ novelId, open, onClose }: { novelId: string; open: boolean; onClose: () => void }) {
  const tr = useT();
  const { toast } = useToast();
  const versions = useApi<{ items: BookVersion[] }>(`/api/novels/${novelId}/versions`);
  const [label, setLabel] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [restoring, setRestoring] = React.useState<BookVersion | null>(null);

  const save = async () => {
    if (!label.trim()) return;
    setBusy("save");
    try {
      await apiPost(`/api/novels/${novelId}/versions`, { label: label.trim() });
      setLabel("");
      await versions.refresh();
      toast({ title: tr("已存版本") });
    } catch (cause) {
      toast({ title: tr("存版本失败"), description: cause instanceof Error ? cause.message : undefined, tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    if (!restoring) return;
    setBusy(restoring.id);
    try {
      const result = await apiPost<{ restored: number }>(`/api/novels/${novelId}/versions/${encodeURIComponent(restoring.id)}/restore`);
      notifyDataChanged("chapters");
      await versions.refresh();
      toast({ title: tr("已恢复"), description: tr("恢复了 {count} 章；恢复前的状态已自动备份。", { count: result.restored }) });
      setRestoring(null);
    } catch (cause) {
      toast({ title: tr("恢复失败"), description: cause instanceof Error ? cause.message : undefined, tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        title={tr("版本")}
        description={tr("把当前全书正文留一份可恢复的快照；也可以回到之前任何一个版本。")}
        width={620}
        footer={
          <div className="flex w-full items-center gap-2">
            <Input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={tr("例如：投稿前、大改之前")}
              maxLength={40}
              className="flex-1"
            />
            <Button size="sm" onClick={save} loading={busy === "save"} disabled={!label.trim()}>
              {tr("存一个版本")}
            </Button>
          </div>
        }
      >
        {versions.loading ? (
          <div className="flex justify-center py-8">
            <Spinner />
          </div>
        ) : (versions.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon={<History className="size-5" aria-hidden />} title={tr("还没有版本")} description={tr("存一个版本，把当前全书的正文留一份快照。")} />
        ) : (
          <ul className="divide-y divide-line">
            {versions.data?.items.map((version) => (
              <li key={version.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-[13px] text-ink">{version.label}</p>
                  <p className="mt-0.5 text-[11.5px] text-ink-3">
                    {formatDateTime(version.at)} · {tr("{count} 章 · {words} 字", { count: version.chapters, words: version.words })}
                  </p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => setRestoring(version)} disabled={Boolean(busy)}>
                  {tr("回到这个版本")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
      <ConfirmDialog
        open={Boolean(restoring)}
        onClose={() => setRestoring(null)}
        onConfirm={restore}
        title={tr("回到「{label}」？", { label: restoring?.label ?? "" })}
        description={tr("恢复后正文会回到该版本；恢复前的当前状态会先自动备份一份。")}
        confirmText={tr("恢复")}
        cancelText={tr("取消")}
      />
    </>
  );
}
