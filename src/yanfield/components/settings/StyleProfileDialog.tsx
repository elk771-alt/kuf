"use client";

import * as React from "react";
import { FileUp, Sparkles, Square, X } from "lucide-react";
import { Badge, Button, Dialog, Input, Spinner, Textarea, useToast } from "@/components/ui/kit";
import { apiPatch, apiPost, notifyDataChanged, streamStyleAnalyze } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { StyleProfile } from "@/lib/style-profile";

export interface StyleProfileDialogProps {
  open: boolean;
  profile: StyleProfile | null;
  onClose: () => void;
  onSaved: (profile: StyleProfile) => void;
}

interface Form {
  name: string;
  sourceKind: "text" | "file";
  sourceName: string;
  sampleText: string;
  traits: string[];
  rules: string;
  summary: string;
}

const EMPTY: Form = { name: "", sourceKind: "text", sourceName: "", sampleText: "", traits: [], rules: "", summary: "" };

function formFromProfile(profile: StyleProfile | null): Form {
  if (!profile) return EMPTY;
  return {
    name: profile.name,
    sourceKind: profile.sourceKind,
    sourceName: profile.sourceName,
    sampleText: profile.sampleText,
    traits: profile.traits,
    rules: profile.rules,
    summary: profile.summary,
  };
}

/** 新建 / 编辑文风档案：粘贴或上传样本 → AI 析出守则 → 作者校对后保存。 */
export function StyleProfileDialog({ open, profile, onClose, onSaved }: StyleProfileDialogProps) {
  const tr = useT();
  const { toast } = useToast();
  const [form, setForm] = React.useState<Form>(EMPTY);
  const [analyzing, setAnalyzing] = React.useState(false);
  const [streamed, setStreamed] = React.useState("");
  const [analyzed, setAnalyzed] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  const fileRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setForm(formFromProfile(profile));
    setStreamed("");
    setAnalyzed(Boolean(profile && (profile.traits.length > 0 || profile.rules)));
    setError(null);
    setAnalyzing(false);
  }, [open, profile]);

  React.useEffect(() => () => abortRef.current?.abort(), []);

  const patch = (next: Partial<Form>) => setForm((prev) => ({ ...prev, ...next }));

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    patch({ sampleText: text, sourceName: file.name, sourceKind: "file" });
    setAnalyzed(false);
    setStreamed("");
  };

  const analyze = async () => {
    if (form.sampleText.trim().length < 80) {
      setError(tr("样本太短，至少贴入几段文字再分析。"));
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setAnalyzing(true);
    setError(null);
    setStreamed("");
    setAnalyzed(false);
    try {
      await streamStyleAnalyze(
        { name: form.name, sampleText: form.sampleText },
        {
          signal: controller.signal,
          onEvent: (event) => {
            if (event.type === "delta") {
              setStreamed((prev) => prev + event.text);
            } else if (event.type === "style-analysis") {
              patch({ traits: event.analysis.traits, rules: event.analysis.rules, summary: event.analysis.summary });
              setAnalyzed(true);
            } else if (event.type === "error") {
              setError(event.message);
            }
          },
        },
      );
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : tr("文风分析失败，请稍后再试"));
      }
    } finally {
      setAnalyzing(false);
      abortRef.current = null;
    }
  };

  const save = async () => {
    const name = form.name.trim();
    if (!name) {
      setError(tr("给这份档案起个名字吧。"));
      return;
    }
    if (!form.sampleText.trim() && !form.rules.trim()) {
      setError(tr("至少贴一段样本，或写几条守则。"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = {
        name,
        sourceKind: form.sourceKind,
        sourceName: form.sourceName.trim(),
        sampleText: form.sampleText,
        traits: form.traits,
        rules: form.rules,
        summary: form.summary,
      };
      const saved = profile
        ? await apiPatch<StyleProfile>(`/api/styles/${profile.id}`, { ...body, expectedUpdatedAt: profile.updatedAt })
        : await apiPost<StyleProfile>("/api/styles", body);
      notifyDataChanged("styles");
      toast({ title: tr("已保存"), description: tr("文风档案「{name}」已保存", { name: saved.name }), tone: "success" });
      onSaved(saved);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tr("保存失败，请稍后再试"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={profile ? tr("编辑文风档案") : tr("新建文风档案")}
      description={tr("贴入你自己的文章，让 AI 析出可复用的写作守则；保存后会在每次生成正文时生效。")}
      width={860}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tr("取消")}
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={saving || analyzing}>
            {saving ? <Spinner size="sm" /> : null}
            {saving ? tr("保存中…") : tr("保存档案")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <Input
            label={tr("档案名")}
            value={form.name}
            onChange={(event) => patch({ name: event.target.value })}
            placeholder={tr("例如：我的冷叙事")}
            maxLength={60}
          />
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.md,text/plain,text/markdown"
            className="hidden"
            onChange={(event) => void pickFile(event.target.files?.[0])}
          />
          <Button variant="secondary" size="sm" icon={<FileUp className="size-3.5" />} onClick={() => fileRef.current?.click()}>
            {tr("上传 txt / md")}
          </Button>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            <Textarea
              label={tr("写作样本")}
              hint={tr("建议 1000–6000 字；只截取有代表性的一部分即可")}
              rows={14}
              value={form.sampleText}
              onChange={(event) => {
                patch({ sampleText: event.target.value, sourceKind: "text", sourceName: "" });
                setAnalyzed(false);
                setStreamed("");
              }}
              placeholder={tr("把最能代表你文风的段落贴到这里…")}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] text-ink-3">
                {form.sampleText.trim() ? tr("约 {count} 字", { count: form.sampleText.trim().length }) : null}
              </span>
              <div className="flex items-center gap-2">
                {analyzing ? (
                  <Button variant="ghost" size="sm" icon={<Square className="size-3" />} onClick={() => abortRef.current?.abort()}>
                    {tr("停止")}
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Sparkles className="size-3.5" />}
                  onClick={() => void analyze()}
                  disabled={analyzing || form.sampleText.trim().length < 80}
                >
                  {analyzing ? tr("正在分析…") : analyzed ? tr("重新分析") : tr("分析文风")}
                </Button>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {analyzing && streamed ? (
              <div className="max-h-40 overflow-auto rounded-md border border-line bg-surface-2/60 p-3 text-[12px] leading-6 text-ink-2 whitespace-pre-wrap">
                {streamed}
              </div>
            ) : null}
            {form.summary ? <p className="text-[12px] leading-6 text-ink-2">{form.summary}</p> : null}
            {form.traits.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {form.traits.map((trait) => (
                  <Badge key={trait} tone="jade">
                    <span className="flex items-center gap-1">
                      {trait}
                      <button
                        type="button"
                        aria-label={tr("移除要点")}
                        className="text-ink-3 hover:text-danger"
                        onClick={() => patch({ traits: form.traits.filter((item) => item !== trait) })}
                      >
                        <X className="size-3" aria-hidden />
                      </button>
                    </span>
                  </Badge>
                ))}
              </div>
            ) : null}
            <Textarea
              label={tr("写作守则")}
              hint={tr("每行一条；会随生成请求一起发给模型")}
              rows={analyzed ? 9 : 7}
              value={form.rules}
              onChange={(event) => patch({ rules: event.target.value })}
              placeholder={tr("例如：句子短，少用形容；对白不解释情绪，让动作带出来。")}
            />
          </div>
        </div>

        {error ? <p className="text-[12px] text-danger">{error}</p> : null}
      </div>
    </Dialog>
  );
}
