"use client";

import * as React from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Eraser,
  Feather,
  Gauge,
  Loader2,
  Maximize2,
  PenLine,
  Save,
  Sparkles,
  Wand2,
} from "lucide-react";
import type { Editor } from "@tiptap/react";
import { Button, Dropdown, IconButton, useToast, type DropdownItem } from "@/components/ui/kit";
import { EditorCanvas, plainTextToHtml } from "./EditorCanvas";
import { MaterialPolishDialog, type MaterialAiMode } from "./MaterialPolishDialog";
import {
  apiPatch,
  notifyDataChanged,
  requestCompletion,
  streamAiTask,
  useApi,
} from "@/lib/client/api";
import type { AppSettings, Material } from "@/lib/types";
import type { SaveState, SelectionInfo } from "@/lib/editor/types";
import { saveCompanion, useCompanionSettings } from "@/lib/ui/companion-store";
import { cn, formatRelativeTime } from "@/lib/ui/cn";
import { useT } from "@/lib/i18n";

const EMPTY_POSITIONS = new Map();
const EMPTY_SELECTION: SelectionInfo = { text: "", from: 0, to: 0, empty: true };

interface MaterialCanvasProps {
  novelId: string;
  materialId: string;
  settings: AppSettings;
  immersive: boolean;
  onExitImmersive: () => void;
  onClose: () => void;
}

const TASK_MESSAGES: Record<MaterialAiMode, string> = {
  polish: "润色选中的素材段落，保持原意和信息量，只改语言。",
  expand: "把选中的素材段落扩写得更充分，保留原意、事实和人物口吻。",
  deai: "改写选中的素材段落，去掉套话、排比腔和过度解释，保留信息。",
  diagnose: "诊断这篇素材：结构、节奏、语言，指出具体问题并给出可执行的修改建议。",
};

const TASK_LABELS: Record<MaterialAiMode, string> = {
  polish: "AI 润色",
  expand: "AI 扩写",
  deai: "AI 去 AI 味",
  diagnose: "AI 诊断",
};

/** 素材页顶部的 AI 快捷任务入口。 */
function MaterialAiMenu({
  disabled,
  onPick,
  onContinue,
}: {
  disabled?: boolean;
  onPick: (mode: MaterialAiMode) => void;
  onContinue: () => void;
}) {
  const tr = useT();
  const items: DropdownItem[] = [
    { label: tr("续写"), icon: <PenLine className="size-4" />, onSelect: onContinue },
    { separator: true },
    { label: tr("扩写"), icon: <Maximize2 className="size-4" />, onSelect: () => onPick("expand") },
    { label: tr("润色"), icon: <Wand2 className="size-4" />, onSelect: () => onPick("polish") },
    { label: tr("去 AI 味"), icon: <Eraser className="size-4" />, onSelect: () => onPick("deai") },
    { separator: true },
    { label: tr("诊断"), icon: <Gauge className="size-4" />, onSelect: () => onPick("diagnose") },
  ];
  return (
    <Dropdown
      width={196}
      trigger={
        <Button size="sm" variant="ghost" disabled={disabled} className="h-7 gap-1 px-2 text-[12px]">
          <Sparkles className="size-3.5" />
          {tr("AI 写作")}
          <ChevronDown className="size-3" />
        </Button>
      }
      items={items}
    />
  );
}

/** 素材写作页：和章节共用同一个正文编辑器，但存到 materials 表。 */
export function MaterialCanvas({ novelId, materialId, settings, immersive, onExitImmersive, onClose }: MaterialCanvasProps) {
  const tr = useT();
  const { toast } = useToast();
  const api = useApi<Material>(`/api/materials/${materialId}`);
  const companionSettings = useCompanionSettings();
  const companionOn = companionSettings.enabled;
  const [ready, setReady] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [content, setContent] = React.useState("");
  const [wordCount, setWordCount] = React.useState(0);
  const [saveState, setSaveState] = React.useState<SaveState>("idle");
  const [lastSavedAt, setLastSavedAt] = React.useState<string | null>(null);
  const baseline = React.useRef({ title: "", content: "" });
  const latest = React.useRef({ title: "", content: "" });
  const savingRef = React.useRef(false);
  const editorRef = React.useRef<Editor | null>(null);
  const taskAbort = React.useRef<AbortController | null>(null);
  const [selection, setSelection] = React.useState<SelectionInfo>(EMPTY_SELECTION);
  const [taskMode, setTaskMode] = React.useState<MaterialAiMode>("polish");
  const [taskOpen, setTaskOpen] = React.useState(false);
  const [taskBusy, setTaskBusy] = React.useState(false);
  const [taskTarget, setTaskTarget] = React.useState<SelectionInfo | null>(null);
  const [taskResult, setTaskResult] = React.useState("");
  const [continuing, setContinuing] = React.useState(false);

  React.useEffect(() => {
    latest.current = { title, content };
  }, [title, content]);

  React.useEffect(() => {
    const material = api.data;
    if (!material || material.id !== materialId || ready) return;
    setTitle(material.title);
    setContent(material.content);
    setWordCount(material.wordCount);
    setLastSavedAt(material.updatedAt);
    baseline.current = { title: material.title, content: material.content };
    setSaveState("saved");
    setReady(true);
  }, [api.data, materialId, ready]);

  const save = React.useCallback(async () => {
    if (savingRef.current) return;
    const next = latest.current;
    if (next.title === baseline.current.title && next.content === baseline.current.content) return;
    savingRef.current = true;
    setSaveState("saving");
    try {
      const saved = await apiPatch<Material>(`/api/materials/${materialId}`, {
        title: next.title,
        content: next.content,
      });
      baseline.current = { title: saved.title, content: saved.content };
      setLastSavedAt(saved.updatedAt);
      setWordCount(saved.wordCount);
      setSaveState("saved");
      notifyDataChanged("materials");
    } catch (cause) {
      setSaveState("error");
      toast({ title: cause instanceof Error ? cause.message : tr("素材保存失败，请稍后再试。"), tone: "error" });
    } finally {
      savingRef.current = false;
    }
  }, [materialId, toast, tr]);

  React.useEffect(() => {
    if (!ready) return;
    if (title === baseline.current.title && content === baseline.current.content) return;
    setSaveState("dirty");
    const timer = window.setTimeout(() => void save(), Math.max(400, settings.autoSaveDelayMs || 900));
    return () => window.clearTimeout(timer);
  }, [title, content, ready, save, settings.autoSaveDelayMs]);

  const close = async () => {
    if (saveState === "dirty" || saveState === "saving") await save();
    onClose();
  };

  React.useEffect(() => () => taskAbort.current?.abort(), []);

  const toggleCompanion = () => {
    const next = !companionOn;
    saveCompanion({ enabled: next });
    toast({
      title: next
        ? tr("伴写已开启：停笔后会在光标后浮出浅灰续写。")
        : tr("伴写已关闭。"),
      tone: next ? "success" : "default",
    });
  };

  const beginTask = (mode: MaterialAiMode, explicit?: SelectionInfo) => {
    const editor = editorRef.current;
    if (!editor) return;
    let target = explicit ?? selection;
    if (mode === "diagnose") {
      const full = editor.getText({ blockSeparator: "\n\n" }).trim();
      if (!full) {
        toast({ title: tr("素材还是空的，先写几句再让 AI 诊断"), tone: "error" });
        return;
      }
      target = { text: full, from: 0, to: 0, empty: true };
    } else if (target.empty || !target.text.trim()) {
      toast({ title: tr("先选中一段文字，再让 AI 改写"), tone: "error" });
      return;
    }
    setTaskMode(mode);
    setTaskTarget(target);
    setTaskResult("");
    setTaskOpen(true);
    void runTask(mode, target, "");
  };

  const runTask = async (mode: MaterialAiMode, target: SelectionInfo, direction: string) => {
    taskAbort.current?.abort();
    const controller = new AbortController();
    taskAbort.current = controller;
    setTaskBusy(true);
    let output = "";
    let failure = "";
    try {
      await streamAiTask(
        {
          novelId,
          chapterId: null,
          feature: mode,
          message: direction.trim() || TASK_MESSAGES[mode],
          instruction: direction.trim() || undefined,
          selection: target.text,
        },
        {
          signal: controller.signal,
          onEvent: (event) => {
            if (event.type === "delta") output += event.text;
            else if (event.type === "error") failure = event.message;
          },
        },
      );
      if (controller.signal.aborted) return;
      if (failure) throw new Error(failure);
      const text = output.trim();
      if (!text) {
        toast({ title: tr("这次没有结果"), tone: "error" });
        return;
      }
      setTaskResult(text);
    } catch (cause) {
      if (controller.signal.aborted) return;
      toast({
        title: tr("{label}失败", { label: tr(TASK_LABELS[mode]) }),
        description: cause instanceof Error ? cause.message : undefined,
        tone: "error",
      });
    } finally {
      setTaskBusy(false);
    }
  };

  const applyTask = (text: string) => {
    const editor = editorRef.current;
    const target = taskTarget;
    const value = text.trim();
    if (!editor || !target || !value || taskMode === "diagnose") return;
    if (target.to > editor.state.doc.content.size) {
      toast({ title: tr("选区已变化，请重新选中后再试"), tone: "error" });
      return;
    }
    editor.chain().focus().insertContentAt({ from: target.from, to: target.to }, plainTextToHtml(value)).run();
    setTaskOpen(false);
    toast({ title: tr("已替换选中段落") });
  };

  const continueWriting = async () => {
    const editor = editorRef.current;
    if (!editor || continuing) return;
    const text = editor.getText({ blockSeparator: "\n\n" }).trim();
    if (text.length < 12) {
      toast({ title: tr("素材还太短，先写几句再续写"), tone: "error" });
      return;
    }
    setContinuing(true);
    try {
      const result = await requestCompletion({
        novelId,
        chapterId: null,
        tail: text.slice(-4000),
        maxChars: 300,
        style: "profile",
        customStyle: "",
      });
      if (!result.text) {
        toast({ title: tr("这次没有续写结果"), tone: "error" });
        return;
      }
      editor
        .chain()
        .focus()
        .insertContentAt(editor.state.doc.content.size, plainTextToHtml(result.text.trim()))
        .run();
      toast({ title: tr("已追加续写") });
    } catch (cause) {
      toast({
        title: tr("AI 续写失败"),
        description: cause instanceof Error ? cause.message : undefined,
        tone: "error",
      });
    } finally {
      setContinuing(false);
    }
  };

  if (api.error) {
    return (
      <div className="m-auto space-y-3 p-6 text-center text-sm text-ink-3">
        <p>{tr("素材加载失败：{error}", { error: api.error })}</p>
        <Button variant="secondary" onClick={() => void api.refresh()}>
          {tr("重新加载")}
        </Button>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="m-auto flex items-center gap-2 p-6 text-sm text-ink-4">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        {tr("正在加载素材…")}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line bg-surface/85 px-2.5">
        <IconButton label={tr("返回章节")} onClick={() => void close()}>
          <ArrowLeft className="size-4" />
        </IconButton>
        <span className="text-[11.5px] text-ink-4">{tr("素材池")}</span>
        <ChevronRight className="size-3 shrink-0 text-ink-4" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">
          {title || tr("未命名素材")}
        </span>
        <span
          className={cn(
            "hidden text-[11px] tabular-nums @min-[560px]:inline",
            saveState === "error" ? "text-danger" : "text-ink-4",
          )}
          aria-live="polite"
        >
          {saveState === "saving"
            ? tr("保存中…")
            : saveState === "dirty"
              ? tr("未保存")
              : saveState === "error"
                ? tr("保存失败")
                : lastSavedAt
                  ? tr("已保存 · {time}", { time: formatRelativeTime(lastSavedAt) })
                  : tr("已保存")}
        </span>
        <IconButton
          label={companionOn ? tr("关闭伴写") : tr("开启伴写")}
          onClick={toggleCompanion}
          className={companionOn ? "text-accent" : undefined}
        >
          <Feather className="size-4" />
        </IconButton>
        <Button size="sm" variant="secondary" onClick={() => void save()} disabled={saveState === "saving"}>
          <Save className="size-3.5" />
          {tr("保存")}
        </Button>
      </header>
      <div className="min-h-0 flex-1">
        <EditorCanvas
          novelId={novelId}
          chapterId={materialId}
          chapterPositions={EMPTY_POSITIONS}
          initialContent={content}
          title={title}
          titlePlaceholder={tr("未命名素材")}
          titleAriaLabel={tr("素材标题")}
          status="draft"
          wordCount={wordCount}
          saveState={saveState}
          lastSavedAt={lastSavedAt}
          updatedAt={lastSavedAt}
          immersive={immersive}
          fontSize={settings.editorFontSize}
          lineHeight={settings.editorLineHeight}
          firstLineIndent={settings.firstLineIndent}
          fontWeight={settings.editorFontWeight}
          letterSpacing={settings.editorLetterSpacing}
          paragraphSpacing={settings.paragraphSpacing}
          pagePaddingX={settings.pagePaddingX}
          pagePaddingY={settings.pagePaddingY}
          maxContentWidth={settings.maxContentWidth}
          showStatusBar={settings.showStatusBar}
          showInlineHints={settings.showInlineHints}
          onTitleChange={setTitle}
          onContentChange={(html, words) => {
            setContent(html);
            setWordCount(words);
          }}
          onStatusChange={() => undefined}
          onEditorReady={(editor) => {
            editorRef.current = editor;
          }}
          onSelectionChange={setSelection}
          onAskAi={() => beginTask("polish")}
          onAiPolish={(target) => beginTask("polish", target)}
          onExitImmersive={onExitImmersive}
          onSave={() => void save()}
          companion={companionOn}
          aiEnabled
          aiBar={
            <MaterialAiMenu
              disabled={taskBusy || continuing}
              onPick={beginTask}
              onContinue={() => void continueWriting()}
            />
          }
        />
      </div>
      <MaterialPolishDialog
        open={taskOpen}
        mode={taskMode}
        selection={taskTarget}
        busy={taskBusy}
        result={taskResult}
        onClose={() => {
          taskAbort.current?.abort();
          setTaskOpen(false);
        }}
        onRun={(direction) => {
          if (taskTarget) void runTask(taskMode, taskTarget, direction);
        }}
        onApply={applyTask}
      />
    </div>
  );
}
