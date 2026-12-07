"use client";

import * as React from "react";
import { FileUp, PenLine, Sparkles, Square, Upload } from "lucide-react";
import { Button, Dialog, Input, Segmented, Spinner, Switch, Textarea, useToast } from "@/components/ui/kit";
import { apiPost, notifyDataChanged, streamCompose } from "@/lib/client/api";
import { plainTextToHtml } from "./EditorCanvas";
import type { AiStreamEvent, Material } from "@/lib/types";
import { useT } from "@/lib/i18n";

export type ComposerMode = "draft" | "write" | "import";

interface MaterialComposerDialogProps {
  open: boolean;
  novelId: string;
  initialMode?: ComposerMode;
  onClose: () => void;
  onCreated: (material: Material) => void;
}

interface Materials {
  outline: boolean;
  cards: boolean;
  archives: boolean;
  style: boolean;
}

const DEFAULT_MATERIALS: Materials = { outline: true, cards: true, archives: true, style: true };
const TEXT_FILE = /\.(txt|md|markdown|text|html?)$/i;

function titleFromFile(name: string): string {
  return name.replace(/\.[^.]+$/, "").trim();
}

/**
 * 素材池的「新建素材」：可以自己写、让 AI 起草，或导入外部文字文档。
 * 起草走 runCompose（chapterId 为空），生成结果先预览，确认后才建成素材。
 */
export function MaterialComposerDialog({ open, novelId, initialMode = "draft", onClose, onCreated }: MaterialComposerDialogProps) {
  const tr = useT();
  const { toast } = useToast();
  const [mode, setMode] = React.useState<ComposerMode>(initialMode);
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [instruction, setInstruction] = React.useState("");
  const [extraText, setExtraText] = React.useState("");
  const [materials, setMaterials] = React.useState<Materials>(DEFAULT_MATERIALS);
  const [output, setOutput] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fileName, setFileName] = React.useState("");
  const abortRef = React.useRef<AbortController | null>(null);
  const fileRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setTitle("");
    setBody("");
    setInstruction("");
    setExtraText("");
    setOutput("");
    setError(null);
    setFileName("");
  }, [open, initialMode]);

  React.useEffect(() => () => abortRef.current?.abort(), []);

  const generate = async () => {
    if (busy) return;
    if (!instruction.trim()) {
      setError(tr("先告诉 AI 这篇素材要写什么。"));
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError(null);
    setOutput("");
    let text = "";
    try {
      await streamCompose(
        {
          novelId,
          chapterId: null,
          instruction: instruction.trim(),
          extraText: extraText.trim() || undefined,
          materials: { ...materials, previous: false },
        },
        {
          signal: controller.signal,
          onEvent: (event: AiStreamEvent) => {
            if (event.type === "delta") {
              text += event.text;
              setOutput((previous) => previous + event.text);
            } else if (event.type === "error") {
              setError(event.message);
            }
          },
        },
      );
      if (controller.signal.aborted) return;
      if (!text.trim()) setError(tr("模型没有返回内容，请重试。"));
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const stop = () => {
    abortRef.current?.abort();
    setBusy(false);
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (!TEXT_FILE.test(file.name)) {
      toast({ title: tr("暂时只支持 .txt、.md、.markdown 和 .html 文档"), tone: "error" });
      return;
    }
    try {
      const raw = await file.text();
      const text = /\.html?$/i.test(file.name)
        ? new DOMParser().parseFromString(raw, "text/html").body.textContent ?? ""
        : raw;
      setBody(text);
      setFileName(file.name);
      if (!title.trim()) setTitle(titleFromFile(file.name));
      if (!text.trim()) toast({ title: tr("这个文件里没有文字"), tone: "error" });
    } catch (cause) {
      toast({ title: cause instanceof Error ? cause.message : tr("读取文件失败"), tone: "error" });
    }
  };

  const create = async (source: "manual" | "ai") => {
    if (creating) return;
    const content = source === "ai" ? output.trim() : body.trim();
    if (source === "ai" && !content) return;
    setCreating(true);
    try {
      const result = await apiPost<{ material: Material }>(`/api/novels/${novelId}/materials`, {
        title: title.trim() || (source === "ai" ? tr("未命名素材") : fileName ? titleFromFile(fileName) : tr("未命名素材")),
        content: plainTextToHtml(content),
      });
      notifyDataChanged("materials");
      notifyDataChanged("graph");
      toast({ title: tr("素材已创建"), tone: "success" });
      onCreated(result.material);
      onClose();
    } catch (cause) {
      toast({ title: cause instanceof Error ? cause.message : tr("创建素材失败，请稍后再试。"), tone: "error" });
    } finally {
      setCreating(false);
    }
  };

  const tabs = [
    { value: "draft" as const, label: tr("AI 起草"), icon: <Sparkles className="size-3.5" /> },
    { value: "write" as const, label: tr("自己写"), icon: <PenLine className="size-3.5" /> },
    { value: "import" as const, label: tr("导入文档"), icon: <Upload className="size-3.5" /> },
  ];

  const disabled = busy || creating;

  const footer =
    mode === "draft" ? (
      <div className="flex w-full flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] text-ink-3">{output ? tr("约 {count} 字", { count: output.replace(/\s/g, "").length }) : tr("不会自动保存，生成后可以再改。")}</span>
        <div className="flex flex-wrap items-center gap-2">
          {busy ? (
            <Button variant="secondary" onClick={stop}><Square className="size-3.5" />{tr("停止")}</Button>
          ) : null}
          <Button variant="ghost" onClick={onClose} disabled={creating}>{tr("取消")}</Button>
          <Button variant="secondary" onClick={() => void generate()} disabled={disabled}>
            {busy ? <Spinner size="sm" /> : <Sparkles className="size-3.5" />}
            {output ? tr("再写一版") : tr("开始写")}
          </Button>
          <Button variant="primary" onClick={() => void create("ai")} disabled={disabled || !output.trim()}>
            {creating ? <Spinner size="sm" /> : null}
            {tr("建成素材")}
          </Button>
        </div>
      </div>
    ) : (
      <div className="flex w-full items-center justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={creating}>{tr("取消")}</Button>
        <Button variant="primary" onClick={() => void create("manual")} disabled={disabled || (mode === "write" && !body.trim() && !title.trim())}>
          {creating ? <Spinner size="sm" /> : null}
          {tr("创建素材")}
        </Button>
      </div>
    );

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={tr("新建素材")}
      description={tr("自己写、让 AI 起草，或把现成的文字文档收进素材池。")}
      width={720}
      footer={footer}
    >
      <div className="space-y-4">
        <Segmented options={tabs} value={mode} onChange={(value) => setMode(value as ComposerMode)} size="sm" />

        <Input
          label={tr("素材标题")}
          placeholder={tr("不填也可以，之后在素材页再改")}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={120}
        />

        {mode === "draft" ? (
          <>
            <Textarea
              label={tr("这篇素材要写什么")}
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              rows={3}
              placeholder={tr("比如：整理码头的地理、规矩和黑话，写成可以直接引用的背景素材。")}
            />
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <Switch checked={materials.outline} onChange={(value) => setMaterials((previous) => ({ ...previous, outline: value }))} label={tr("大纲")} />
              <Switch checked={materials.cards} onChange={(value) => setMaterials((previous) => ({ ...previous, cards: value }))} label={tr("角色与设定")} />
              <Switch checked={materials.archives} onChange={(value) => setMaterials((previous) => ({ ...previous, archives: value }))} label={tr("故事档案")} />
              <Switch checked={materials.style} onChange={(value) => setMaterials((previous) => ({ ...previous, style: value }))} label={tr("文风档案")} />
            </div>
            <Textarea
              label={tr("外部素材（可选）")}
              hint={tr("把参考资料、访谈、笔记贴进来，起草时会一起用。")}
              value={extraText}
              onChange={(event) => setExtraText(event.target.value)}
              rows={4}
            />
            {output ? (
              <Textarea
                label={tr("起草结果")}
                hint={tr("可以直接改，确认后建成素材。")}
                value={output}
                onChange={(event) => setOutput(event.target.value)}
                rows={10}
              />
            ) : null}
            {error ? <p className="text-[12px] text-danger">{error}</p> : null}
          </>
        ) : mode === "import" ? (
          <>
            <input
              ref={fileRef}
              type="file"
              accept=".txt,.md,.markdown,.text,.html,.htm"
              className="hidden"
              onChange={(event) => void readFile(event.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex w-full flex-col items-center gap-1.5 rounded-lg border border-dashed border-line bg-surface-2/40 px-4 py-6 text-center text-[12px] text-ink-3 transition-colors hover:border-accent/50 hover:text-ink-2"
            >
              <FileUp className="size-5 text-ink-4" aria-hidden />
              <span className="font-medium text-ink-2">{fileName || tr("选择文字文档")}</span>
              <span className="text-[11px] text-ink-4">{tr("支持 .txt、.md、.markdown、.html；.docx 请先另存为纯文本")}</span>
            </button>
            <Textarea
              label={tr("或者直接粘贴")}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              rows={10}
              placeholder={tr("把外部素材粘贴到这里，建成素材后可以继续编辑。")}
            />
          </>
        ) : (
          <>
            <Textarea
              label={tr("先写正文")}
              hint={tr("也可以先建空白素材，进素材页再写。")}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              rows={10}
              placeholder={tr("从第一段开始写…")}
            />
          </>
        )}
      </div>
    </Dialog>
  );
}
