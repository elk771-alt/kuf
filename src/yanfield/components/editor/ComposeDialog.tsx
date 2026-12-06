"use client";

import * as React from "react";
import { PenLine, Sparkles, Square } from "lucide-react";
import { Button, Dialog, Switch, Textarea } from "@/components/ui/kit";
import { useEditorBridge } from "@/lib/editor/bridge";
import { streamCompose, useApi } from "@/lib/client/api";
import { BookMarked } from "lucide-react";
import type { KnowledgeEntry } from "@/lib/knowledge";
import { useT } from "@/lib/i18n";
import type { AiStreamEvent } from "@/lib/types";

interface ComposeDialogProps {
  open: boolean;
  onClose: () => void;
  novelId: string;
  chapterId: string | null;
}

interface Materials {
  previous: boolean;
  outline: boolean;
  cards: boolean;
  archives: boolean;
  style: boolean;
}

const DEFAULT_MATERIALS: Materials = { previous: true, outline: true, cards: true, archives: true, style: true };

/** 起草：带资料、带指令、流式生成一整段，作者确认后再落进正文。 */
export function ComposeDialog({ open, onClose, novelId, chapterId }: ComposeDialogProps) {
  const tr = useT();
  const bridge = useEditorBridge();
  const [materials, setMaterials] = React.useState<Materials>(DEFAULT_MATERIALS);
  const [instruction, setInstruction] = React.useState("");
  const [extraText, setExtraText] = React.useState("");
  const [output, setOutput] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const [selection, setSelection] = React.useState("");
  const [knowledgeIds, setKnowledgeIds] = React.useState<string[]>([]);
  const knowledgeApi = useApi<{ items: KnowledgeEntry[] }>(open ? "/api/knowledge" : null);
  const knowledge = knowledgeApi.data?.items ?? [];

  React.useEffect(() => {
    if (!open) return;
    setSelection(bridge?.getSelectionText()?.trim() ?? "");
    setKnowledgeIds([]);
    setError(null);
  }, [open, bridge]);

  React.useEffect(() => () => abortRef.current?.abort(), []);

  const generate = React.useCallback(async () => {
    if (!bridge) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError(null);
    setOutput("");
    try {
      await streamCompose(
        {
          novelId,
          chapterId,
          instruction: instruction.trim() || tr("顺承上文往下写"),
          selection: selection || undefined,
          extraText: extraText.trim() || undefined,
          materials,
          knowledgeIds: knowledgeIds.length ? knowledgeIds : undefined,
        },
        {
          signal: controller.signal,
          onEvent: (event: AiStreamEvent) => {
            if (event.type === "delta") setOutput((previous) => previous + event.text);
            else if (event.type === "error") setError(event.message);
            else if (event.type === "done") setBusy(false);
          },
        },
      );
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }, [bridge, chapterId, extraText, instruction, knowledgeIds, materials, novelId, selection, tr]);

  const stop = React.useCallback(() => {
    abortRef.current?.abort();
    setBusy(false);
  }, []);

  const insert = (mode: "insert" | "replace" | "append") => {
    if (!bridge || !output.trim()) return;
    if (mode === "replace" && selection) bridge.replaceSelection(output);
    else if (mode === "append") bridge.appendText(output);
    else bridge.insertText(output);
    setOutput("");
    onClose();
  };

  const presets = [
    { label: tr("顺承上文往下写"), text: tr("顺承上文往下写"), needsSelection: false },
    { label: tr("按这些资料写一场戏"), text: tr("根据资料写一场戏，有人物动作与对白，不要概述。"), needsSelection: false },
    { label: tr("改写选中的段落"), text: tr("改写选中的段落，保留情节与信息，只改进表达。"), needsSelection: true },
    { label: tr("把这一段扩写"), text: tr("把这一段扩写，补足细节、动作与感官，不要注水。"), needsSelection: false },
    { label: tr("收束本章"), text: tr("把这一章收束住，留下一个让人想翻下一页的钩子。"), needsSelection: false },
  ];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={
        <span className="inline-flex items-center gap-2">
          <PenLine className="size-4" />
          {tr("起草")}
        </span>
      }
      description={tr("给主题、要求或资料，它写一整段；你看过、改过，再放进正文。")}
      width={720}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="text-[12px] text-ink-3">
            {output ? tr("约 {count} 字", { count: output.replace(/\s/g, "").length }) : tr("不会自动写入，插入前可以再改。")}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {busy ? (
              <Button variant="secondary" onClick={stop}>
                <Square className="size-3.5" />{tr("停止")}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => insert("append")} disabled={!output.trim() || busy}>{tr("追加到章末")}</Button>
            {selection ? (
              <Button variant="secondary" onClick={() => insert("replace")} disabled={!output.trim() || busy}>{tr("替换选中")}</Button>
            ) : null}
            <Button variant="primary" onClick={() => insert("insert")} disabled={!output.trim() || busy}>{tr("插入光标处")}</Button>
            <Button variant="primary" onClick={generate} disabled={busy || !bridge}>
              <Sparkles className="size-3.5" />{output ? tr("再写一版") : tr("开始写")}</Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Switch checked={materials.previous} onChange={(value) => setMaterials((previous) => ({ ...previous, previous: value }))} label={tr("本章上文")} />
          <Switch checked={materials.outline} onChange={(value) => setMaterials((previous) => ({ ...previous, outline: value }))} label={tr("大纲")} />
          <Switch checked={materials.cards} onChange={(value) => setMaterials((previous) => ({ ...previous, cards: value }))} label={tr("角色与设定")} />
          <Switch checked={materials.archives} onChange={(value) => setMaterials((previous) => ({ ...previous, archives: value }))} label={tr("故事档案")} />
          <Switch checked={materials.style} onChange={(value) => setMaterials((previous) => ({ ...previous, style: value }))} label={tr("文风档案")} />
        </div>

        <div className="flex flex-wrap gap-2">
          {presets.map((preset) => {
            const disabled = preset.needsSelection && !selection;
            return (
              <button
                key={preset.label}
                type="button"
                disabled={disabled}
                onClick={() => setInstruction(preset.text)}
                className="rounded-full border border-line bg-surface px-3 py-1 text-[12px] text-ink-2 transition hover:border-accent/50 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        {selection ? (
          <p className="rounded-md border border-accent/30 bg-accent-soft/40 px-3 py-2 text-[12px] leading-relaxed text-ink-2">
            {tr("已选中 {count} 字，会以「改写选中」的方式处理。", { count: selection.replace(/\s/g, "").length })}
          </p>
        ) : null}

        <Textarea
          label={tr("这一句要它做什么")}
          placeholder={tr("比如：让两人在码头吵起来，最后一句收在雨声上。")}
          value={instruction}
          onChange={(event) => setInstruction(event.target.value)}
          rows={3}
        />
        {knowledge.length > 0 ? (
          <div className="space-y-1.5">
            <p className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-2">
              <BookMarked className="size-3.5" />
              {tr("引用知识（可多选）")}
            </p>
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {knowledge.slice(0, 24).map((entry) => {
                const picked = knowledgeIds.includes(entry.id);
                return (
                  <button
                    key={entry.id}
                    type="button"
                    aria-pressed={picked}
                    onClick={() => setKnowledgeIds((current) => picked ? current.filter((id) => id !== entry.id) : [...current, entry.id])}
                    className={
                      picked
                        ? "rounded-full border border-accent/60 bg-accent-soft px-2.5 py-1 text-[11.5px] text-ink"
                        : "rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] text-ink-3 hover:text-ink"
                    }
                  >
                    {entry.title}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-ink-4">{tr("在 设置 → 知识库 里维护，这里只挑这次要用的。")}</p>
          </div>
        ) : null}
        <Textarea
          label={tr("临时素材（可选）")}
          hint={tr("粘贴设定、史料、对白片段或别处摘来的句子，只用于这一次。")}
          placeholder={tr("把素材贴在这里……")}
          value={extraText}
          onChange={(event) => setExtraText(event.target.value)}
          rows={4}
        />

        {error ? <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</p> : null}

        <div>
          <p className="mb-1.5 text-[12px] font-medium text-ink-3">{tr("它写出来的")}</p>
          {output ? (
            <div className="scroll-thin max-h-[38vh] overflow-y-auto whitespace-pre-wrap rounded-md border border-line bg-paper px-4 py-3 text-[14px] leading-8 text-ink">
              {output}
            </div>
          ) : (
            <div className="rounded-md border border-dashed border-line bg-surface-2/40 px-4 py-6 text-center text-[13px] text-ink-3">
              {busy ? tr("正在写……") : tr("选好资料，写一句要求，点「开始写」。")}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
