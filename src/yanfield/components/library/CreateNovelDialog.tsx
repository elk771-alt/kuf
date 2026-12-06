"use client";

import * as React from "react";
import { BookPlus } from "lucide-react";
import { Button, Dialog, Input, Segmented, Select, Textarea } from "@/components/ui/kit";
import { apiPost, notifyDataChanged } from "@/lib/client/api";
import { TEMPLATES } from "@/lib/templates";
import type { WritingTemplate } from "@/lib/templates";
import { useApi } from "@/lib/client/api";
import { GENRES, type Novel } from "@/lib/types";
import { useT } from "@/lib/i18n";
import { useRouter } from "next/navigation";
import { isSingleLayout } from "@/lib/templates";
import { CoverPicker } from "./CoverPicker";

export interface CreateNovelDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (novel: Novel) => void;
}

const EMPTY_FORM = {
  title: "",
  genre: GENRES[0] as string,
  templateId: "novel",
  subtitle: "",
  synopsis: "",
  volumeTitle: "",
  coverKey: "ink",
};

/** 新建作品 Dialog：基本信息 + 可选的初始卷。 */
export function CreateNovelDialog({ open, onClose, onCreated }: CreateNovelDialogProps) {
  const tr = useT();
  const customTemplates = useApi<{ items: WritingTemplate[] }>("/api/templates");
  const templateOptions = [...TEMPLATES, ...(customTemplates.data?.items ?? [])].map((template) => ({ value: template.id, label: tr(template.label) }));
  const [form, setForm] = React.useState(EMPTY_FORM);
  const [saving, setSaving] = React.useState(false);
  const [startMode, setStartMode] = React.useState<"blank" | "chapters" | null>(null);
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setForm(EMPTY_FORM);
    setStartMode(null);
    setError(null);
    setSaving(false);
  }, [open]);

  const update = <K extends keyof typeof EMPTY_FORM>(key: K, value: (typeof EMPTY_FORM)[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
  };

  const submit = async () => {
    const title = form.title.trim();
    if (!title) {
      setError(tr("先给作品起个名字吧。"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const novel = await apiPost<Novel>("/api/novels", {
        title,
        genre: form.genre,
        templateId: form.templateId,
        subtitle: form.subtitle.trim(),
        synopsis: form.synopsis.trim(),
        coverKey: form.coverKey,
      });
      if (form.coverKey.startsWith("data:image/")) {
        try {
          const cover = await apiPost<{ coverKey: string }>(`/api/novels/${novel.id}/cover`, { image: form.coverKey });
          novel.coverKey = cover.coverKey;
        } catch {
          /* 封面没存上不影响建书，可到编辑里再传 */
        }
      }
      const mode = startMode ?? (isSingleLayout(form.templateId) ? "blank" : "chapters");
      if (mode === "blank") {
        // 单篇：直接给一篇空白正文，不先建「第一章」，需要分章时再拆。
        const chapter = await apiPost<{ id: string }>("/api/chapters", {
          novelId: novel.id,
          title: tr("正文"),
          content: "",
        });
        notifyDataChanged("novels");
        onCreated(novel);
        router.push(`/editor/${novel.id}?chapterId=${chapter.id}`);
        return;
      }
      const volumeTitle = form.volumeTitle.trim();
      if (volumeTitle) {
        await apiPost(`/api/volumes`, { novelId: novel.id, title: volumeTitle });
      }
      notifyDataChanged("novels");
      onCreated(novel);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tr("创建失败，请稍后再试。"));
    } finally {
      setSaving(false);
    }
  };

  const effectiveMode = startMode ?? (isSingleLayout(form.templateId) ? "blank" : "chapters");

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr("新建作品")}
      description={tr("先建一个容器，之后可以随时补大纲、设定与角色。")}
      width={560}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {tr("取消")}
          </Button>
          <Button variant="primary" icon={<BookPlus className="size-4" />} onClick={submit} loading={saving}>
            {tr("创建作品")}
          </Button>
        </>
      }
    >
      <form
        className="space-y-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Input
          label={tr("书名")}
          autoFocus
          maxLength={80}
          value={form.title}
          onChange={(event) => update("title", event.target.value)}
          placeholder={tr("例如：海边的信")}
          error={error}
        />
        <div className="grid gap-3.5 sm:grid-cols-2">
          <Select
            label={tr("类型")}
            value={form.genre}
            onChange={(event) => update("genre", event.target.value)}
            options={GENRES.map((item) => ({ value: item, label: tr(item) }))}
          />
          <Select
            label={tr("文体模板")}
            value={form.templateId}
            onChange={(event) => update("templateId", event.target.value)}
            options={templateOptions}
            hint={tr("决定这本书按什么体例写；创建后仍可改。")}
          />
          <div className="space-y-1.5">
            <p className="text-[12.5px] font-medium text-ink-2">{tr("开始方式")}</p>
            <Segmented
              size="sm"
              value={effectiveMode}
              onChange={(value) => setStartMode(value as "blank" | "chapters")}
              options={[
                { value: "blank", label: tr("空白页") },
                { value: "chapters", label: tr("分章") },
              ]}
            />
            <p className="text-[11.5px] leading-4 text-ink-3">
              {effectiveMode === "blank" ? tr("从一篇空白正文开始，需要时再分章。") : tr("先建第一卷与第一章，适合长篇。")}
            </p>
          </div>
          <Input
            label={tr("一句话简介")}
            maxLength={120}
            value={form.subtitle}
            onChange={(event) => update("subtitle", event.target.value)}
            placeholder={tr("出现在封面与书架上")}
          />
        </div>
        <CoverPicker value={form.coverKey} onChange={(coverKey) => update("coverKey", coverKey)} />
        <Textarea
          label={tr("作品简介")}
          rows={4}
          value={form.synopsis}
          onChange={(event) => update("synopsis", event.target.value)}
          placeholder={tr("这本书讲什么？主角是谁？想写出什么感觉？")}
        />
        <Input
          label={tr("初始卷（可选）")}
          maxLength={60}
          value={form.volumeTitle}
          onChange={(event) => update("volumeTitle", event.target.value)}
          placeholder={tr("例如：第一卷 · 退潮")}
          hint={tr("留空则稍后在大纲里创建")}
        />
      </form>
    </Dialog>
  );
}
