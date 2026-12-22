"use client";

import * as React from "react";
import {
  Compass, Copy, Eraser, Gauge, Layers, ListTree, PenLine, Send, Sparkles, Square, Trash2, X,
} from "lucide-react";
import { Button, useToast } from "@/components/ui/kit";
import { streamDocumentAi, type DocumentAiRequest } from "@/lib/client/api";
import type { EditorBridge } from "@/lib/editor/bridge";
import type { SelectionInfo } from "@/lib/editor/types";
import { useT } from "@/lib/i18n";

type DocumentAiMode = NonNullable<DocumentAiRequest["mode"]>;

interface TaskDef {
  key: string;
  mode: DocumentAiMode;
  label: string;
  hint: string;
  icon: React.ReactNode;
  needsSelection?: boolean;
  instruction: string;
}

const TASKS: TaskDef[] = [
  {
    key: "continue", mode: "continue", label: "续写", hint: "承接文档末尾续写约 600 字", icon: <PenLine className="size-3.5" />,
    instruction: "承接当前文档末尾续写约 600 字。直接给出可以追加到文档末尾的新正文，不要重复已有内容。",
  },
  {
    key: "expand", mode: "expand", label: "扩写", hint: "把选中的段落扩写得更丰满（需选中正文）", icon: <Layers className="size-3.5" />,
    needsSelection: true, instruction: "扩写当前选中的段落，使场景、动作或心理更具体。只输出扩写后的替换文本。",
  },
  {
    key: "polish", mode: "polish", label: "润色", hint: "润色选中段落，保持原意与口吻（需选中正文）", icon: <Sparkles className="size-3.5" />,
    needsSelection: true, instruction: "润色当前选中的段落，保持其余正文和人物事实不变。只输出润色后的替换文本。",
  },
  {
    key: "deai", mode: "deai", label: "去 AI 味", hint: "改写选中段落，去除 AI 腔调与套话（需选中正文）", icon: <Eraser className="size-3.5" />,
    needsSelection: true, instruction: "改写当前选中的段落，去除 AI 腔调与套话，保持原意和人物口吻。只输出改写后的替换文本。",
  },
  {
    key: "diagnose", mode: "diagnose", label: "诊断", hint: "体检当前文档：节奏、冲突、人物动机与一致性", icon: <Gauge className="size-3.5" />,
    instruction: "请体检当前文档的节奏、冲突、人物动机、逻辑一致性和文风，并给出具体可执行的修改建议。",
  },
  {
    key: "plot", mode: "plot", label: "剧情推演", hint: "推演接下来 3–5 个情节走向", icon: <Compass className="size-3.5" />,
    instruction: "请基于当前文档推演接下来 3–5 个可能的情节走向，说明核心冲突、关键转折、伏笔与风险。只输出规划，不要写正文。",
  },
  {
    key: "outline", mode: "outline", label: "大纲", hint: "为当前文档生成或补全文章大纲", icon: <ListTree className="size-3.5" />,
    instruction: "请基于当前文档整理一份可执行的文章大纲，标出核心事件、信息推进和情节转折。",
  },
];

interface Turn {
  id: string;
  role: "user" | "assistant";
  content: string;
  mode?: DocumentAiMode;
  phase?: "streaming" | "done" | "error";
  model?: string;
  apply?: boolean;
}

export interface DocumentAiPanelProps {
  documentId: string;
  title: string;
  selection: SelectionInfo;
  bridge: EditorBridge | null;
  getDocumentText: () => string;
  companionEnabled: boolean;
  onToggleCompanion: () => void;
  focusSignal: number;
  onClose: () => void;
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `turn-${Date.now()}-${Math.random()}`;
}

export function DocumentAiPanel({
  documentId, title, selection, bridge, getDocumentText, companionEnabled, onToggleCompanion, focusSignal, onClose,
}: DocumentAiPanelProps) {
  const tr = useT();
  const { toast } = useToast();
  const [turns, setTurns] = React.useState<Turn[]>([]);
  const [input, setInput] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [modelLabel, setModelLabel] = React.useState("");
  const [composing, setComposing] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const endRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => () => abortRef.current?.abort(), []);
  React.useEffect(() => {
    if (focusSignal > 0) inputRef.current?.focus();
  }, [focusSignal]);
  React.useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [turns]);

  const selectedText = React.useCallback(() => {
    return (bridge?.getSelectionText() ?? selection.text).trim();
  }, [bridge, selection.text]);

  const stop = React.useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setTurns((current) => current.map((turn) => turn.phase === "streaming" ? { ...turn, phase: "done" } : turn));
  }, []);

  const send = React.useCallback(async (mode: DocumentAiMode, rawInstruction: string) => {
    const instruction = rawInstruction.trim();
    if (!instruction || busy) return;
    const chosen = selectedText();
    const needsSelection = mode === "expand" || mode === "polish" || mode === "deai";
    if (needsSelection && !chosen) {
      toast({ title: tr("先在正文中选中要处理的段落"), tone: "error" });
      return;
    }
    const history = turns
      .filter((turn) => turn.content.trim() && turn.phase !== "streaming" && turn.phase !== "error")
      .map((turn) => ({ role: turn.role, content: turn.content }))
      .slice(-8);
    const user: Turn = { id: newId(), role: "user", content: instruction };
    const replyId = newId();
    const reply: Turn = {
      id: replyId, role: "assistant", content: "", mode, phase: "streaming",
      apply: mode === "continue" || mode === "expand" || mode === "polish" || mode === "deai",
    };
    setTurns((current) => [...current, user, reply]);
    setInput("");
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    let finalError = "";
    const update = (patch: Partial<Turn>) => {
      setTurns((current) => current.map((turn) => turn.id === replyId ? { ...turn, ...patch } : turn));
    };
    try {
      await streamDocumentAi(documentId, {
        mode,
        instruction,
        documentText: getDocumentText(),
        documentTitle: title,
        selection: chosen || undefined,
        history,
      }, {
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === "meta") {
            setModelLabel(`${event.provider} / ${event.model}`);
          } else if (event.type === "delta") {
            setTurns((current) => current.map((turn) => turn.id === replyId ? { ...turn, content: turn.content + event.text } : turn));
          } else if (event.type === "done") {
            update({ phase: "done" });
          } else if (event.type === "error") {
            finalError = event.message;
            update({ phase: "error", content: event.message });
          }
        },
      });
      if (!finalError) update({ phase: "done" });
    } catch (cause) {
      if (controller.signal.aborted) {
        update({ phase: "done" });
      } else {
        const message = cause instanceof Error ? cause.message : String(cause);
        update({ phase: "error", content: message });
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
    }
  }, [busy, documentId, getDocumentText, selectedText, title, toast, tr, turns]);

  const applyText = (turn: Turn, kind: "insert" | "replace" | "append") => {
    if (!turn.content.trim() || !bridge) return;
    if (kind === "replace" && selection.empty) {
      toast({ title: tr("先在正文中选中要替换的文字"), tone: "error" });
      return;
    }
    if (kind === "insert") bridge.insertText(turn.content);
    else if (kind === "replace") bridge.replaceSelection(turn.content);
    else bridge.appendText(turn.content);
    toast({ title: tr("已写入文档，可撤销"), tone: "success" });
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: tr("已复制"), tone: "success" });
    } catch { /* 剪贴板不可用时仍可直接选中文本 */ }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface" aria-label={tr("文档 AI 协作面板")}>
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2.5">
        <span className="flex size-7 items-center justify-center rounded-md bg-accent-soft text-accent"><Sparkles className="size-4" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[13px] font-semibold text-ink">{tr("AI 协作")}</h2>
          <p className="truncate text-[10.5px] text-ink-4">{modelLabel || tr("以当前文档为上下文")}</p>
        </div>
        <button type="button" className="flex size-7 items-center justify-center rounded-sm text-ink-3 hover:bg-surface-2 hover:text-ink" onClick={onClose} aria-label={tr("收起 AI 协作面板")} title={tr("收起")}>
          <X className="size-4" aria-hidden />
        </button>
      </div>

      <div className="shrink-0 border-b border-line px-3 py-2.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-ink-3">{tr("写作快捷任务")}</span>
          <button type="button" role="switch" aria-checked={companionEnabled} aria-label={tr("行内续写伴写")} onClick={onToggleCompanion} className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${companionEnabled ? "bg-accent" : "bg-line"}`}>
            <span className={`block size-4 rounded-full bg-surface shadow-xs transition-transform ${companionEnabled ? "translate-x-4" : ""}`} />
          </button>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {TASKS.map((task) => (
            <button key={task.key} type="button" title={tr(task.hint)} disabled={busy} onClick={() => void send(task.mode, task.instruction)} className="flex min-w-0 flex-col items-center gap-1 rounded-md px-1 py-1.5 text-[10.5px] text-ink-3 transition-colors hover:bg-accent-soft hover:text-accent disabled:opacity-40">
              {task.icon}{tr(task.label)}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[10px] leading-relaxed text-ink-4">{tr("选中正文后，可使用润色、扩写和去 AI 味。行内伴写会在停笔后把续写显示为浅灰字，按 Tab 接受。")}</p>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {turns.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
            <Sparkles className="size-6 text-accent/60" aria-hidden />
            <p className="text-[12.5px] text-ink-3">{tr("让 AI 帮你续写、润色、诊断或推演情节")}</p>
            <p className="text-[11px] leading-relaxed text-ink-4">{tr("AI 会读取当前文档和选中的文字；结果不会自动保存，确认后再写入正文。")}</p>
          </div>
        ) : turns.map((turn) => (
          <div key={turn.id} className={`mb-3 flex ${turn.role === "user" ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[94%] rounded-lg px-3 py-2 text-[12px] leading-relaxed ${turn.role === "user" ? "bg-accent text-white" : "border border-line bg-surface-2/45 text-ink"}`}>
              <div className="whitespace-pre-wrap break-words">{turn.content || (turn.phase === "streaming" ? tr("正在思考…") : "")}</div>
              {turn.role === "assistant" && turn.phase !== "streaming" && turn.phase !== "error" ? (
                <div className="mt-2 flex flex-wrap gap-1 border-t border-line/70 pt-2">
                  {turn.apply ? <>
                    <button type="button" onClick={() => applyText(turn, "replace")} disabled={selection.empty} className="rounded px-1.5 py-0.5 text-[10.5px] text-accent hover:bg-accent-soft disabled:opacity-35">{tr("替换选中")}</button>
                    <button type="button" onClick={() => applyText(turn, "insert")} className="rounded px-1.5 py-0.5 text-[10.5px] text-accent hover:bg-accent-soft">{tr("插入光标处")}</button>
                    <button type="button" onClick={() => applyText(turn, "append")} className="rounded px-1.5 py-0.5 text-[10.5px] text-accent hover:bg-accent-soft">{tr("追加到文末")}</button>
                  </> : null}
                  <button type="button" onClick={() => void copy(turn.content)} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-ink-3 hover:bg-surface-2"><Copy className="size-3" aria-hidden />{tr("复制")}</button>
                </div>
              ) : null}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <div className="shrink-0 border-t border-line p-2.5">
        {turns.some((turn) => turn.role === "assistant") ? (
          <div className="mb-1.5 flex justify-end">
            <button type="button" disabled={busy} onClick={() => setTurns([])} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-ink-4 hover:bg-surface-2 hover:text-ink disabled:opacity-40"><Trash2 className="size-3" aria-hidden />{tr("清空对话")}</button>
          </div>
        ) : null}
        <div className="rounded-lg border border-line bg-surface focus-within:border-accent/55">
          <textarea
            ref={inputRef}
            value={input}
            rows={3}
            onChange={(event) => setInput(event.target.value)}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !composing) {
                event.preventDefault();
                void send("chat", input);
              }
            }}
            aria-label={tr("告诉 AI 如何协助写作")}
            placeholder={tr("告诉 AI 你想怎么写，例如：把这段写得更克制…")}
            className="block w-full resize-none bg-transparent px-3 py-2 text-[12px] leading-relaxed text-ink outline-none placeholder:text-ink-4"
          />
          <div className="flex items-center justify-between gap-2 px-2 pb-2">
            <span className="text-[10px] text-ink-4">{selection.empty ? tr("当前未选中正文") : tr("已选中 {n} 字", { n: selection.text.length })}</span>
            {busy ? (
              <Button size="sm" variant="secondary" icon={<Square className="size-3" />} onClick={stop}>{tr("停止")}</Button>
            ) : (
              <Button size="sm" variant="primary" icon={<Send className="size-3" />} onClick={() => void send("chat", input)} disabled={!input.trim()}>{tr("发送")}</Button>
            )}
          </div>
        </div>
        <p className="mt-1.5 text-center text-[10px] text-ink-4">{tr("Enter 发送 · Shift+Enter 换行")}</p>
      </div>
    </div>
  );
}
