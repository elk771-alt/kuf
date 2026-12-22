"use client";

import * as React from "react";
import { FolderOpen } from "lucide-react";
import { Button, Card, Input, Select, Switch, useToast } from "@/components/ui/kit";
import { apiPatch, apiPost, useApi } from "@/lib/client/api";
import { useT } from "@/lib/i18n";

interface FileSettings {
  root: string;
  defaultRoot: string;
  autoBackup: boolean;
  keepBackups: number;
}

/** 设置 · 本地文件：作品文件夹和独立文档放哪、长什么样、怎么打开。 */
export function FilesSection() {
  const tr = useT();
  const { toast } = useToast();
  const { data } = useApi<FileSettings>("/api/files");
  const [root, setRoot] = React.useState("");
  const [autoBackup, setAutoBackup] = React.useState(true);
  const [keepBackups, setKeepBackups] = React.useState(12);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!data) return;
    if (data.root) setRoot(data.root);
    setAutoBackup(data.autoBackup);
    setKeepBackups(data.keepBackups);
  }, [data]);

  const saveBackup = async (patch: { autoBackup?: boolean; keepBackups?: number }) => {
    try {
      await apiPatch("/api/files", patch);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tr("保存失败"));
    }
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await apiPatch("/api/files", { root: root.trim() });
      toast({ title: tr("已保存"), description: tr("新作品和文档文件会建在这里；已有作品可重新导出到新位置。") });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tr("保存失败"));
    } finally {
      setSaving(false);
    }
  };

  const reveal = async () => {
    try {
      await apiPost("/api/files/reveal", { path: root.trim() });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tr("打开失败"));
    }
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-4 p-4">
        <Switch
          checked={autoBackup}
          onChange={(value) => {
            setAutoBackup(value);
            void saveBackup({ autoBackup: value });
          }}
          label={tr("自动备份")}
          hint={tr("保存正文后，把整个库的快照放进这本书的「备份」文件夹；同一本书 10 分钟内只留一份。")}
        />
        <Select
          label={tr("保留份数")}
          hint={tr("超出份数时删掉最旧的快照。")}
          value={String(keepBackups)}
          onChange={(event) => {
            const next = Number(event.target.value);
            setKeepBackups(next);
            void saveBackup({ keepBackups: next });
          }}
          options={[
            { value: "5", label: tr("5 份") },
            { value: "12", label: tr("12 份") },
            { value: "24", label: tr("24 份") },
            { value: "50", label: tr("50 份") },
          ]}
        />
        <Input
          label={tr("本地文件根目录")}
          hint={tr("每本书会在这里建一个子文件夹：正文 / 素材 / 导出 / 备份；独立文档存到「文档」。")}
          value={root}
          onChange={(event) => setRoot(event.target.value)}
          placeholder={data?.defaultRoot ?? "~/Documents/起笔"}
        />
        {error ? <p className="text-[12px] text-danger">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={save} loading={saving} disabled={!root.trim() || root.trim() === data?.root}>
            {tr("保存")}
          </Button>
          <Button size="sm" variant="secondary" onClick={reveal} disabled={!root.trim()}>
            <FolderOpen className="mr-1 size-4" />
            {tr("打开文件夹")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setRoot(data?.defaultRoot ?? "")} disabled={!data?.defaultRoot}>
            {tr("恢复默认")}
          </Button>
        </div>
      </Card>

      <Card className="space-y-2 p-4 text-[12.5px] leading-5 text-ink-2">
        <p className="font-medium text-ink">{tr("现在文件都在哪")}</p>
        <p>{tr("正文、结构、设置仍然存在数据库 ~/.dsh/clio/clio.db 里；上传的封面在 ~/.dsh/clio/covers/，运行日志在 ~/.dsh/clio/logs/。")}</p>
        <p>{tr("作品文件夹和「文档」都是可读的副本：在写作台或输出页点「导出到文件夹」，就会刷新 正文/Chapter.md、素材/素材.md 与 导出/整本.md；在文档页点「存到文件」，会把当前文档写成「文档/标题-短ID.md」。")}</p>
        <p className="text-ink-3">{tr("数据库是唯一真相源，文件夹里的改动不会反向写回；这样不会出现「数据库和文件谁对」的问题。")}</p>
      </Card>
    </div>
  );
}
