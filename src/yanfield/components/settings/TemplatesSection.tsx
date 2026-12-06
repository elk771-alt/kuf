"use client";

import * as React from "react";
import { PencilLine, Plus, Trash2 } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, Dialog, IconButton, Input, Select, Textarea, useToast } from "@/components/ui/kit";
import { apiDelete, apiPatch, apiPost, useApi } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import { TEMPLATES, type TemplateExportKind, type TemplateSection, type WritingTemplate } from "@/lib/templates";

interface FormState {
  name: string;
  description: string;
  unitLabel: string;
  groupLabel: string;
  exportKind: TemplateExportKind;
  aiGuide: string;
  sections: TemplateSection[];
}

const EMPTY_FORM: FormState = {
  name: "",
  description: "",
  unitLabel: "章",
  groupLabel: "卷",
  exportKind: "prose",
  aiGuide: "",
  sections: [{ title: "", hint: "", placeholder: "" }],
};

const EXPORT_OPTIONS: Array<{ value: TemplateExportKind; label: string }> = [
  { value: "prose", label: "散文/小说排版" },
  { value: "screenplay", label: "剧本（场/动作/对白）" },
  { value: "paper", label: "论文（节标题编号）" },
  { value: "shots", label: "镜头表（导出为表格）" },
  { value: "document", label: "公文/文章（节标题编号）" },
];

/** 设置 · 模板：内置模板只读展示，自定义模板从零建、可改可删。 */
export function TemplatesSection() {
  const tr = useT();
  const { toast } = useToast();
  const custom = useApi<{ items: WritingTemplate[] }>("/api/templates");
  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<WritingTemplate | null>(null);
  const [form, setForm] = React.useState<FormState>(EMPTY_FORM);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = React.useState<WritingTemplate | null>(null);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((current) => ({ ...current, [key]: value }));
  const updateSection = (index: number, patch: Partial<TemplateSection>) => {
    setForm((current) => ({
      ...current,
      sections: current.sections.map((section, i) => (i === index ? { ...section, ...patch } : section)),
    }));
  };

  const startCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, sections: [{ title: "", hint: "", placeholder: "" }] });
    setError(null);
    setOpen(true);
  };

  const startEdit = (template: WritingTemplate) => {
    setEditing(template);
    setForm({
      name: template.label,
      description: template.description,
      unitLabel: template.unitLabel,
      groupLabel: template.groupLabel,
      exportKind: template.exportKind,
      aiGuide: template.aiGuide,
      sections: template.sections.length ? template.sections.map((section) => ({ ...section })) : [{ title: "", hint: "", placeholder: "" }],
    });
    setError(null);
    setOpen(true);
  };

  const save = async () => {
    if (!form.name.trim()) {
      setError(tr("模板名不能为空"));
      return;
    }
    const sections = form.sections.filter((section) => section.title.trim());
    if (sections.length === 0) {
      setError(tr("至少加一个小节"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        await apiPatch(`/api/templates/${editing.id}`, { ...form, sections });
        toast({ title: tr("模板已保存") });
      } else {
        await apiPost("/api/templates", { ...form, sections });
        toast({ title: tr("模板已创建") });
      }
      setOpen(false);
      custom.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : tr("保存失败"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!pendingDelete) return;
    try {
      await apiDelete(`/api/templates/${pendingDelete.id}`);
      toast({ title: tr("模板已删除") });
      setPendingDelete(null);
      custom.refresh();
    } catch (caught) {
      toast({ title: tr("删除失败"), description: caught instanceof Error ? caught.message : undefined, tone: "error" });
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[13px] font-medium text-ink">{tr("自定义模板")}</p>
            <p className="mt-1 text-[12px] leading-6 text-ink-3">
              {tr("从零写一个自己的体例：单元叫什么、分几节、每节该写什么。建好后会出现在新建作品的「文体模板」里，AI 会按它写，导出也按它的排版走。")}
            </p>
          </div>
          <Button size="sm" onClick={startCreate}>
            <Plus className="size-3.5" />
            {tr("新建模板")}
          </Button>
        </div>
        {custom.data?.items.length ? (
          <ul className="mt-3 divide-y divide-line">
            {custom.data.items.map((template) => (
              <li key={template.id} className="flex items-center gap-2 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[13px] font-medium text-ink">{template.label}</span>
                    <Badge>{tr("自定义")}</Badge>
                    <span className="text-[11px] text-ink-4">{template.unitLabel} / {template.groupLabel}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[11.5px] text-ink-3">
                    {template.description}
                    {template.sections.length ? ` · ${template.sections.map((section) => section.title).join(" / ")}` : ""}
                  </p>
                </div>
                <IconButton label={tr("编辑模板")} onClick={() => startEdit(template)}>
                  <PencilLine className="size-3.5" />
                </IconButton>
                <IconButton label={tr("删除模板")} onClick={() => setPendingDelete(template)} className="text-ink-3 hover:text-danger">
                  <Trash2 className="size-3.5" />
                </IconButton>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 rounded-lg border border-dashed border-line px-3 py-4 text-center text-[12px] text-ink-3">
            {tr("还没有自定义模板。模板可以只写给一种文体，比如「栏目稿」「实验记录」「短剧单集」。")}
          </p>
        )}
      </Card>

      <Card className="p-4">
        <p className="text-[13px] font-medium text-ink">{tr("内置模板")}</p>
        <ul className="mt-2.5 grid gap-2 sm:grid-cols-2">
          {TEMPLATES.map((template) => (
            <li key={template.id} className="rounded-lg border border-line px-3 py-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[12.5px] text-ink">{tr(template.label)}</span>
                <Badge>{tr("内置")}</Badge>
              </div>
              <p className="mt-0.5 text-[11.5px] leading-5 text-ink-3">{tr(template.description)}</p>
            </li>
          ))}
        </ul>
      </Card>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? tr("编辑模板") : tr("新建模板")}
        description={tr("单元是这本书的一章/一场/一节；小节是每次新建单元时预置的骨架。")}
        width={680}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {tr("取消")}
            </Button>
            <Button onClick={() => void save()} disabled={busy}>
              {busy ? tr("保存中…") : tr("保存模板")}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label={tr("模板名")} maxLength={30} value={form.name} onChange={(event) => update("name", event.target.value)} placeholder={tr("例如：栏目稿")} />
            <Input label={tr("一句话说明")} maxLength={60} value={form.description} onChange={(event) => update("description", event.target.value)} placeholder={tr("给什么人、写什么")} />
            <Input label={tr("单元叫法")} maxLength={6} value={form.unitLabel} onChange={(event) => update("unitLabel", event.target.value)} hint={tr("例如：章、场、集、节、篇")} />
            <Input label={tr("分组叫法")} maxLength={6} value={form.groupLabel} onChange={(event) => update("groupLabel", event.target.value)} hint={tr("例如：卷、幕、季、辑")} />
          </div>
          <Select
            label={tr("导出排版")}
            value={form.exportKind}
            onChange={(event) => update("exportKind", event.target.value as TemplateExportKind)}
            options={EXPORT_OPTIONS.map((option) => ({ value: option.value, label: tr(option.label) }))}
            hint={tr("决定 Word / Markdown 的标题层级、缩进与表格。")}
          />
          <Textarea
            label={tr("体例要求（给 AI）")}
            rows={3}
            maxLength={2000}
            value={form.aiGuide}
            onChange={(event) => update("aiGuide", event.target.value)}
            placeholder={tr("例如：每节 300–500 字；先结论后展开；不写形容词堆叠；引用数据要标来源。")}
            hint={tr("会作为「文体模板」注入写作与起草的上下文。")}
          />
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[12.5px] font-medium text-ink-2">{tr("小节骨架")}</p>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setForm((current) => ({ ...current, sections: [...current.sections, { title: "", hint: "", placeholder: "" }] }))}
              >
                <Plus className="size-3.5" />
                {tr("加一节")}
              </Button>
            </div>
            {form.sections.map((section, index) => (
              <div key={index} className="grid gap-2 rounded-lg border border-line p-2.5 sm:grid-cols-[1fr_2fr_auto]">
                <Input value={section.title} maxLength={40} placeholder={tr("小节名")} onChange={(event) => updateSection(index, { title: event.target.value })} />
                <Input value={section.hint} maxLength={200} placeholder={tr("这一节写什么")} onChange={(event) => updateSection(index, { hint: event.target.value })} />
                <IconButton
                  label={tr("删除这一节")}
                  onClick={() => setForm((current) => ({ ...current, sections: current.sections.filter((_, i) => i !== index) }))}
                  disabled={form.sections.length <= 1}
                  className="text-ink-3 hover:text-danger"
                >
                  <Trash2 className="size-3.5" />
                </IconButton>
              </div>
            ))}
          </div>
          {error ? <p className="text-[12px] text-danger">{error}</p> : null}
        </div>
      </Dialog>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={tr("删除模板？")}
        description={tr("已用这个模板建的作品不受影响，但之后不能再选它。")}
        confirmText={tr("删除")}
        danger
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void remove()}
      />
    </div>
  );
}
