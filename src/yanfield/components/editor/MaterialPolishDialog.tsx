"use client";

import * as React from "react";
import { Sparkles } from "lucide-react";
import { Button, Dialog, Spinner, Textarea } from "@/components/ui/kit";
import type { SelectionInfo } from "@/lib/editor/types";
import { useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";

export type MaterialAiMode = "polish" | "expand" | "deai" | "diagnose";

export interface MaterialPolishDialogProps {
  open: boolean;
  mode: MaterialAiMode;
  selection: SelectionInfo | null;
  busy: boolean;
  result: string;
  onClose: () => void;
  onRun: (direction: string) => void;
  onApply: (text: string) => void;
}

const DIRECTIONS: Array<{ label: string; zh: string; en: string }> = [
  { label: "更简洁", zh: "更简洁，删掉多余修饰", en: "more concise; cut redundant modifiers" },
  { label: "更有画面感", zh: "更有画面感，多写动作与感官细节", en: "more vivid; add action and sensory detail" },
  { label: "更口语", zh: "更口语，像人物真的会说的话", en: "more conversational, like real dialogue" },
  { label: "更克制", zh: "更克制，不煽情，不解释情绪", en: "more restrained; no melodrama, no explaining emotion" },
  { label: "加强节奏", zh: "加强节奏，把长句拆短", en: "tighter rhythm; split long sentences" },
];

const MODE_META: Record<MaterialAiMode, { title: string; description: string; apply: string | null }> = {
  polish: {
    title: "AI 润色素材",
    description: "只改选中的这一段，其余正文保持不动。",
    apply: "替换选中",
  },
  expand: {
    title: "AI 扩写素材",
    description: "把选中的段落写得更充分，保留原意、事实和人物口吻。",
    apply: "替换选中",
  },
  deai: {
    title: "AI 去 AI 味",
    description: "改写选中段落，去掉套话、排比腔和过度解释。",
    apply: "替换选中",
  },
  diagnose: {
    title: "AI 诊断素材",
    description: "检查这篇素材的结构、节奏与语言，给出可执行的修改建议。",
    apply: null,
  },
};

/**
 * 素材页的 AI 改写：润色 / 扩写 / 去 AI 味 / 诊断。
 * 结果先在弹窗里预览，确认后才替换选中段落；诊断只读。
 */
export function MaterialPolishDialog({
  open,
  mode,
  selection,
  busy,
  result,
  onClose,
  onRun,
  onApply,
}: MaterialPolishDialogProps) {
  const tr = useT();
  const locale = useLocale();
  const [direction, setDirection] = React.useState("");
  const [draft, setDraft] = React.useState("");

  React.useEffect(() => {
    if (!open) return;
    setDirection("");
    setDraft("");
  }, [open, mode]);

  React.useEffect(() => {
    if (result) setDraft(result);
  }, [result]);

  const append = (value: string) => {
    setDirection((previous) => (previous.trim() ? `${previous.trim()}，${value}` : value));
  };

  const meta = MODE_META[mode];
  const source = selection?.text ?? "";
  const readOnly = mode === "diagnose";

  const footer = readOnly ? (
    <Button variant="secondary" onClick={onClose}>
      {tr("关闭")}
    </Button>
  ) : result ? (
    <>
      <Button variant="ghost" onClick={onClose}>
        {tr("取消")}
      </Button>
      <Button variant="secondary" onClick={() => onRun(direction)} disabled={busy}>
        {busy ? <Spinner size="sm" /> : null}
        {tr("重新生成")}
      </Button>
      <Button variant="primary" onClick={() => onApply(draft)} disabled={busy || !draft.trim()}>
        {tr(meta.apply ?? "替换选中")}
      </Button>
    </>
  ) : (
    <>
      <Button variant="ghost" onClick={onClose} disabled={busy}>
        {tr("取消")}
      </Button>
      <Button variant="primary" onClick={() => onRun(direction)} disabled={busy || !source}>
        {busy ? <Spinner size="sm" /> : <Sparkles className="size-3.5" />}
        {tr("开始生成")}
      </Button>
    </>
  );

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={tr(meta.title)}
      description={tr(meta.description)}
      width={600}
      footer={footer}
    >
      <div className="space-y-4">
        {source ? (
          <div>
            <p className="mb-1.5 text-[12px] font-medium text-ink-2">{tr("选中的段落")}</p>
            <div className="scroll-thin max-h-28 overflow-y-auto rounded-md border border-line bg-surface-2/60 px-3 py-2 text-[13px] leading-relaxed text-ink-2">
              {source}
            </div>
          </div>
        ) : null}

        {!result ? (
          <>
            {mode === "polish" ? (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {DIRECTIONS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => append(locale === "en" ? item.en : item.zh)}
                      className={cn(
                        "rounded-full border border-line bg-surface px-2.5 py-1 text-[12px] text-ink-2 transition-colors",
                        "hover:border-line-strong hover:bg-surface-2 hover:text-ink",
                      )}
                    >
                      {tr(item.label)}
                    </button>
                  ))}
                </div>
                <Textarea
                  label={tr("润色方向（可选）")}
                  hint={tr("例如：更克制，少形容词，多写动作和细节")}
                  value={direction}
                  onChange={(event) => setDirection(event.target.value)}
                  rows={3}
                  placeholder={tr("不填就只调整语言，不改事实和情节。")}
                />
              </>
            ) : (
              <p className="text-[12px] text-ink-4">{tr("生成后可以再改，确认才会替换选中段落。")}</p>
            )}
          </>
        ) : readOnly ? (
          <div>
            <p className="mb-1.5 text-[12px] font-medium text-ink-2">{tr("诊断结果")}</p>
            <div className="scroll-thin max-h-80 overflow-y-auto whitespace-pre-wrap rounded-md border border-line bg-surface-2/60 px-3 py-2 text-[13px] leading-relaxed text-ink-2">
              {result}
            </div>
          </div>
        ) : (
          <Textarea
            label={tr("生成结果")}
            hint={tr("可以直接修改结果，再替换选中的段落。")}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={10}
          />
        )}
      </div>
    </Dialog>
  );
}
