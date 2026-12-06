"use client";

import * as React from "react";
import { Download, FolderInput } from "lucide-react";
import { Button, Dialog, Input, Select } from "@/components/ui/kit";
import { apiPost } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import { downloadNovelExport } from "./utils";

export interface ExportDialogProps {
  open: boolean;
  onClose: () => void;
  novelId: string;
  novelTitle: string;
}

const VAULT_KEY = "clio:obsidian-vault";

/** 导出：整本书下载（Markdown / 纯文本 / 剧本），或按章写进 Obsidian 库。 */
export function ExportDialog({ open, onClose, novelId, novelTitle }: ExportDialogProps) {
  const tr = useT();
  const [format, setFormat] = React.useState<"md" | "txt" | "fountain">("md");
  const [vaultPath, setVaultPath] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setResult(null);
    setError(null);
    setBusy(false);
    try {
      setVaultPath(localStorage.getItem(VAULT_KEY) ?? "");
    } catch {
      setVaultPath("");
    }
  }, [open]);

  const exportObsidian = async () => {
    const path = vaultPath.trim();
    if (!path) {
      setError(tr("请先填写 Obsidian 库的文件夹路径"));
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      localStorage.setItem(VAULT_KEY, path);
      const data = await apiPost<{ dir: string; files: number }>(`/api/export/${novelId}/obsidian`, { vaultPath: path });
      setResult(tr("已写入 {files} 个文件到：{dir}", { files: data.files, dir: data.dir }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tr("写入失败，请检查路径。"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr("导出《{title}》", { title: novelTitle })}
      description={tr("整本下载，或按章写进 Obsidian 库。")}
      width={560}
      footer={
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          {tr("关闭")}
        </Button>
      }
    >
      <div className="space-y-5">
        <div className="space-y-3">
          <Select
            label={tr("下载格式")}
            value={format}
            onChange={(event) => setFormat(event.target.value as typeof format)}
            options={[
              { value: "md", label: "Markdown（.md）" },
              { value: "txt", label: tr("纯文本（.txt）") },
              { value: "fountain", label: tr("剧本 Fountain（.fountain）") },
            ]}
            hint={tr("剧本格式每章生成一个场景标题，正文作为动作行；剧本模板的作品更适合。")}
          />
          <Button
            variant="secondary"
            icon={<Download className="size-4" />}
            onClick={() => downloadNovelExport(novelId, { format, scope: "book" })}
          >
            {tr("下载全书")}
          </Button>
        </div>

        <div className="space-y-2 border-t border-line pt-4">
          <Input
            label={tr("Obsidian 库文件夹")}
            value={vaultPath}
            onChange={(event) => setVaultPath(event.target.value)}
            placeholder="/Users/你/Documents/Obsidian/我的库"
            hint={tr("会在库里建「起笔 / 书名」文件夹，每章一个笔记，另加索引。")}
            error={error}
          />
          <Button variant="secondary" icon={<FolderInput className="size-4" />} onClick={() => void exportObsidian()} loading={busy}>
            {tr("写入 Obsidian")}
          </Button>
          {result ? <p className="text-[12px] leading-5 text-ink-2">{result}</p> : null}
        </div>
      </div>
    </Dialog>
  );
}
