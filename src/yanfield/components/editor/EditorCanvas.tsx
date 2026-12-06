"use client";

import * as React from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { BlockIds } from "@/components/editor/block-ids";
import { GhostText, currentGhost } from "@/components/editor/ghost-text";
import { useCompanionSettings } from "@/lib/ui/companion-store";
import { apiPost, requestCompletion } from "@/lib/client/api";
import Placeholder from "@tiptap/extension-placeholder";
import CharacterCount from "@tiptap/extension-character-count";
import Highlight from "@tiptap/extension-highlight";
import { AlertTriangle, MessagesSquare, Minimize2, X } from "lucide-react";
import { IconButton, Sheet, Skeleton, Tooltip, useToast } from "@/components/ui/kit";
import { cn, countWords, formatDateTime, formatWords } from "@/lib/ui/cn";
import { useT } from "@/lib/i18n";
import { useLocalStorageState } from "@/lib/ui/hooks";
import type { ChapterStatus } from "@/lib/types";
import { emitSelection } from "@/lib/editor/events";
import type { SaveState, SelectionInfo } from "@/lib/editor/types";
import { SaveIndicator } from "./SaveIndicator";
import { SaveButton } from "./SaveButton";
import { StatusMenu } from "./StatusMenu";
import { SelectionToolbar } from "./SelectionToolbar";
import { FindReplaceBar } from "./FindReplaceBar";
import { FindHighlight, revealProsePosition } from "@/lib/editor/find-highlight";
import { InactiveSelection } from "@/lib/editor/inactive-selection";
import { isHistoryTransaction } from "@tiptap/pm/history";
import { FormatToolbar } from "./FormatToolbar";
import type { ReviewTarget } from "@/lib/editor/agent-review";
import { AgentReview } from "./AgentReview";
import type { AgentRun } from "@/lib/ai/agent/types";
import { EditorStatusBar } from "./EditorStatusBar";

export interface ChapterEditorPosition {
  head: number;
  scrollTop: number;
}

interface EditorCanvasProps {
  novelId: string;
  chapterId: string | null;
  chapterPositions?: Map<string, ChapterEditorPosition>;
  /** 初始正文 HTML（切章时同步进编辑器） */
  initialContent: string;
  title: string;
  chapterNumber?: number;
  status: ChapterStatus;
  wordCount: number;
  saveState: SaveState;
  lastSavedAt: string | null;
  updatedAt: string | null;
  immersive: boolean;
  /** 正文字号 / 行高 / 首行缩进（来自 AppSettings） */
  fontSize: number;
  lineHeight: number;
  firstLineIndent: boolean;
  /** 排版：字重 / 字距(em) / 段间距(px) */
  fontWeight: number;
  letterSpacing: number;
  paragraphSpacing: number;
  /** 页面内边距（px）与最大阅读宽度（0 = 自适应） */
  pagePaddingX: number;
  pagePaddingY: number;
  maxContentWidth: number;
  /** 是否显示底部字数 / 保存状态条 */
  showStatusBar: boolean;
  /** 是否显示正文内的 AI 提示标注（预留） */
  showInlineHints: boolean;
  onTitleChange: (title: string) => void;
  onContentChange: (html: string, wordCount: number) => void;
  onStatusChange: (status: ChapterStatus) => void;
  onEditorReady: (editor: Editor | null, chapterId: string | null) => void;
  onSelectionChange: (selection: SelectionInfo) => void;
  onAskAi: () => void;
  onExitImmersive: () => void;
  onSave: () => void;
  /** 行内伴写：停笔后自动贴出浅灰续写 */
  companion?: boolean;
  /** 正文顶部的 AI 快捷任务条插槽（由上层注入，保持本组件与 AI 解耦） */
  aiBar?: React.ReactNode;
  review?: {run:AgentRun;changeId:string}|null;
  onReviewTarget?: (target: ReviewTarget) => void;
  onCloseReview?:()=>void;
}

const EMPTY_SELECTION: SelectionInfo = { text: "", from: 0, to: 0, empty: true };

/** 读取编辑器当前选区（纯文本） */
function readSelection(editor: Editor): SelectionInfo {
  const { from, to, empty } = editor.state.selection;
  const text = empty ? "" : editor.state.doc.textBetween(from, to, "\n");
  return { text, from, to, empty };
}

/** 打字机滚动：把光标放到滚动容器可见高度的约 38% 处 */
const TYPEWRITER_TARGET_RATIO = 0.38;

/**
 * 专注段落的样式：globals.css 不在本次改动范围，所以随组件内联注入。
 * 只作用在 .prose-paper 的直接子块上：当前块保留完整对比度，其余块整体淡化。
 */
const FOCUS_PARAGRAPH_CSS = `
.prose-paper[data-focus-paragraph="on"] > :is(p, h1, h2, h3, blockquote, ul, ol, pre, hr) {
  opacity: 0.4;
  transition: opacity 180ms ease;
}
.prose-paper[data-focus-paragraph="on"] > .is-focus-block {
  opacity: 1;
}
@media (prefers-reduced-motion: reduce) {
  .prose-paper[data-focus-paragraph="on"] > :is(p, h1, h2, h3, blockquote, ul, ol, pre, hr) {
    transition: none;
  }
}
`;

/** 统计非空文本块（段落）数量 */
function countParagraphs(doc: {
  descendants(callback: (node: { isTextblock: boolean; textContent: string }) => void): void;
}): number {
  let count = 0;
  doc.descendants((node) => {
    if (node.isTextblock && node.textContent.trim().length > 0) count += 1;
  });
  return count;
}

/** 取光标所在「顶层块」的 DOM（段落 / 标题 / 引用 / 列表），供专注段落加 is-focus-block */
function findFocusBlockDom(editor: Editor): HTMLElement | null {
  const { $from } = editor.state.selection;
  if ($from.depth < 1) return null;
  const dom = editor.view.nodeDOM($from.before(1));
  return dom instanceof HTMLElement ? dom : null;
}

/**
 * 中栏正文：
 * - 章节标题输入框（衬线大号、无边框）
 * - Tiptap 3 正文，居中阅读宽度，自动保存由外部 hook 驱动
 * - 底部状态条（字数 / 保存状态 / 更新时间）
 * - 选区浮动工具条 + 选区广播给 AI 面板
 */
export function EditorCanvas(props: EditorCanvasProps) {
  const {
    novelId,
    chapterId,
    chapterPositions,
    initialContent,
    title,
    chapterNumber,
    status,
    wordCount,
    saveState,
    lastSavedAt,
    updatedAt,
    immersive,
    fontSize,
    lineHeight,
    firstLineIndent,
    fontWeight,
    letterSpacing,
    paragraphSpacing,
    pagePaddingX,
    pagePaddingY,
    maxContentWidth,
    showStatusBar,
    showInlineHints,
    onTitleChange,
    onContentChange,
    onStatusChange,
    onEditorReady,
    onSelectionChange,
    onAskAi,
    onExitImmersive,
    onSave,
    companion = false,
    aiBar,
    review,
    onCloseReview,
  onReviewTarget,
  } = props;

  const tr = useT();

  const pendingReview = Boolean(review?.run.changes.some(c => c.id === review.changeId && c.state === "pending"));

  // 最新 props 放 ref，供编辑器事件回调读取，避免 useEditor 闭包过期
  const handlersRef = React.useRef(props);
  React.useEffect(() => {
    handlersRef.current = props;
  });

  const [selection, setSelection] = React.useState<SelectionInfo>(EMPTY_SELECTION);
  const selectionSetterRef = React.useRef(setSelection);
  selectionSetterRef.current = setSelection;

  /** 正文滚动容器：打字机滚动需要它来算可视区 */
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const [paragraphCount, setParagraphCount] = React.useState(0);

  /** 查找替换浮条 */
  const [findOpen, setFindOpen] = React.useState(false);
  const [findRequest, setFindRequest] = React.useState(0);

  /** 写作辅助开关：默认关闭，localStorage 记忆（刷新后保持） */
  const [typewriter, setTypewriter] = useLocalStorageState<boolean>("clio:editor:typewriter", false);
  const [focusParagraph, setFocusParagraph] = useLocalStorageState<boolean>("clio:editor:focus-paragraph", false);

  const extensions = React.useMemo(
    () => [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      Placeholder.configure({ placeholder: tr("在这里落笔……写成段落，别写成 PPT。") }),
      Highlight.configure({ multicolor: false }),
      FindHighlight,
      InactiveSelection,
      CharacterCount,
      BlockIds,
      GhostText,
    ],
    [tr],
  );

  const editor = useEditor({
    immediatelyRender: false,
    extensions,
    content: initialContent || "<p></p>",
    editorProps: {
      attributes: {
        class: "prose-paper min-h-[56vh] max-w-none outline-none",
        spellcheck: "false",
        "aria-label": tr("章节正文"),
      },
    },
    onUpdate: ({ editor: instance }) => {
      const html = instance.getHTML();
      handlersRef.current.onContentChange(html, countWords(html));
    },
    onTransaction: ({ editor: instance, transaction }) => {
      if (!isHistoryTransaction(transaction)) return;
      const position = transaction.before.content.findDiffStart(transaction.doc.content);
      if (position === null) return;
      window.requestAnimationFrame(() => {
        if (!instance.isDestroyed && instance.state.doc === transaction.doc) {
          revealProsePosition(instance.view, position);
        }
      });
    },
    onSelectionUpdate: ({ editor: instance }) => {
      const info = readSelection(instance);
      selectionSetterRef.current(info);
      handlersRef.current.onSelectionChange(info);
      emitSelection({ ...info, chapterId: handlersRef.current.chapterId });
    },
  });

  // 把编辑器实例交给上层（用于构造 EditorBridge）
  React.useEffect(() => {
    handlersRef.current.onEditorReady(editor ?? null, chapterId);
    return () => {
      handlersRef.current.onEditorReady(null, chapterId);
    };
  }, [editor, chapterId]);

  // 行内伴写：光标停在所在段落末尾、选区为空时，停笔 900ms 请求一小段续写，以幽灵字贴出。
  const companionSettings = useCompanionSettings();
  const { toast } = useToast();

  const saveSelectionAsFragment = React.useCallback(async () => {
    const text = selection.text.trim();
    if (!text) return;
    try {
      await apiPost(`/api/novels/${novelId}/fragments`, { body: text, source: "selection" });
      toast({ title: tr("已存为碎片"), description: tr("可在碎片池里整理成故事。") });
    } catch (error) {
      toast({ title: tr("存为碎片失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    }
  }, [novelId, selection.text, toast, tr]);

  const companionErrorShown = React.useRef(false);
  const [companionError, setCompanionError] = React.useState<string | null>(null);
  /** 模型状态提示：加载中 / 已就绪（显示几秒后自动收起） */
  const [companionState, setCompanionState] = React.useState<{ phase: "loading" | "ready"; model?: string } | null>(null);
  const companionStateTimer = React.useRef<number | undefined>(undefined);

  React.useEffect(() => {
    if (companionState?.phase !== "ready") return;
    const timer = window.setTimeout(() => setCompanionState((current) => (current?.phase === "ready" ? null : current)), 6000);
    return () => window.clearTimeout(timer);
  }, [companionState]);

  React.useEffect(() => {
    if (!editor) return;
    if (!companion) {
      editor.commands.clearGhost();
      setCompanionError(null);
      // 开关关着时不做任何请求，但留一条日志，排查「没反应」时能立刻看出是关掉了。
      void apiPost("/api/diagnostics/log", {
        level: "info",
        scope: "companion",
        message: "伴写开关关闭（顶栏羽毛或 Alt+B 可重新开启）",
      }).catch(() => undefined);
      return;
    }
    let disposed = false;
    let inFlight: AbortController | null = null;
    let lastEditAt = Date.now();
    let retryAfter = 0;

    const tick = async () => {
      if (disposed || editor.isDestroyed || inFlight) return;
      if (Date.now() < retryAfter) return;
      if (editor.view.composing) return;
      if (currentGhost(editor)) return;
      const { selection } = editor.state;
      if (!selection.empty) return;
      // 停在段落末尾就够：不要求光标在全篇最后，写完回车或停在中间段落也能接。
      if (selection.$from.parentOffset < selection.$from.parent.content.size) return;
      if (Date.now() - lastEditAt < companionSettings.pauseMs) return;
      const from = Math.max(1, selection.from - companionSettings.contextChars);
      const tail = editor.state.doc.textBetween(from, selection.from, "\n");
      if (tail.trim().length < 12) return;

      inFlight = new AbortController();
      window.clearTimeout(companionStateTimer.current);
      companionStateTimer.current = window.setTimeout(() => {
        if (!disposed && !editor.isDestroyed) setCompanionState({ phase: "loading" });
      }, 700);
      try {
        const result = await requestCompletion(
          {
            novelId,
            chapterId,
            tail,
            maxChars: companionSettings.suggestionChars,
            style: companionSettings.style,
            customStyle: companionSettings.customStyle,
          },
          inFlight.signal,
        );
        window.clearTimeout(companionStateTimer.current);
        if (disposed || editor.isDestroyed) return;
        if (result.text) {
          const current = editor.state.selection;
          if (current.empty && current.$from.parentOffset >= current.$from.parent.content.size && !currentGhost(editor)) {
            editor.commands.showGhost(result.text);
          }
        }
        setCompanionError(null);
        companionErrorShown.current = false;
        setCompanionState({ phase: "ready", model: result.model || result.provider });
        const readyKey = `clio:companion-ready:${result.model || result.provider}`;
        try {
          if (!window.sessionStorage.getItem(readyKey)) {
            window.sessionStorage.setItem(readyKey, "1");
            toast({ title: tr("模型已就绪"), description: result.model || result.provider, tone: "success", duration: 4000 });
          }
        } catch {
          /* sessionStorage 不可用时忽略 */
        }
      } catch (error) {
        window.clearTimeout(companionStateTimer.current);
        if (disposed || inFlight?.signal.aborted) return;
        // 出错后歇 15 秒再试，避免每 1.5 秒重复请求同一个坏配置。
        retryAfter = Date.now() + 15000;
        if (companionErrorShown.current) return;
        companionErrorShown.current = true;
        const message = error instanceof Error && error.message ? error.message : tr("未知错误");
        setCompanionError(message);
        console.error("[clio] companion failed", error);
        void apiPost("/api/diagnostics/log", {
          level: "error",
          scope: "companion",
          message,
          data: { chapterId, tailChars: tail.length },
        }).catch(() => undefined);
        toast({ title: tr("伴写没有接上"), description: message, tone: "error", duration: 8000 });
      } finally {
        inFlight = null;
      }
    };

    const onEdit = () => {
      lastEditAt = Date.now();
      editor.commands.clearGhost();
    };
    editor.on("update", onEdit);
    // 轮询而不是只依赖事件：输入法结束、自动保存、切回窗口都可能吞掉某一次 update。
    const timer = window.setInterval(() => void tick(), 400);
    return () => {
      disposed = true;
      window.clearTimeout(companionStateTimer.current);
      window.clearInterval(timer);
      editor.off("update", onEdit);
    };
  }, [editor, companion, chapterId, novelId, companionSettings, tr]);

  // EditorWorkbench mounts a fresh editor per chapter so history cannot cross chapters.
  React.useLayoutEffect(() => {
    if (!editor || !chapterId) return;
    const scroller = scrollRef.current;
    const saved = chapterPositions?.get(chapterId);
    if (saved) {
      editor.commands.setTextSelection(Math.min(saved.head, editor.state.doc.content.size));
      if (scroller) scroller.scrollTop = saved.scrollTop;
    }
    selectionSetterRef.current(EMPTY_SELECTION);
    handlersRef.current.onSelectionChange(EMPTY_SELECTION);
    emitSelection({ ...EMPTY_SELECTION, chapterId });
    return () => {
      if (editor.isDestroyed || !scroller) return;
      chapterPositions?.set(chapterId, { head: editor.state.selection.head, scrollTop: scroller.scrollTop });
    };
  }, [editor, chapterId, chapterPositions]);

  // 段落数：随正文更新刷新；切章时 setContent 不派发 update，所以依赖 chapterId 兜底重算
  React.useEffect(() => {
    if (!editor) {
      setParagraphCount(0);
      return;
    }
    const recount = () => setParagraphCount(countParagraphs(editor.state.doc));
    recount();
    editor.on("update", recount);
    return () => {
      editor.off("update", recount);
    };
  }, [editor, chapterId]);

  // 专注段落 / 打字机滚动：关闭时不干预滚动，并在切换、卸载时清理干净
  React.useEffect(() => {
    if (!editor) return;
    const root = editor.view.dom as HTMLElement;

    const clearFocusBlock = () => {
      root.querySelectorAll(".is-focus-block").forEach((node) => node.classList.remove("is-focus-block"));
      root.removeAttribute("data-focus-paragraph");
    };

    const syncFocusBlock = () => {
      if (!focusParagraph) {
        clearFocusBlock();
        return;
      }
      root.setAttribute("data-focus-paragraph", "on");
      const block = findFocusBlockDom(editor);
      root.querySelectorAll(".is-focus-block").forEach((node) => {
        if (node !== block) node.classList.remove("is-focus-block");
      });
      block?.classList.add("is-focus-block");
    };

    const scrollCaretToViewport = () => {
      const container = scrollRef.current;
      if (!container) return;
      try {
        const caret = editor.view.coordsAtPos(editor.state.selection.head);
        const rect = container.getBoundingClientRect();
        const caretOffset = caret.top - rect.top;
        const targetOffset = rect.height * TYPEWRITER_TARGET_RATIO;
        const delta = caretOffset - targetOffset;
        if (Math.abs(delta) < 24) return;
        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        container.scrollTo({ top: container.scrollTop + delta, behavior: reduceMotion ? "auto" : "smooth" });
      } catch {
        /* coordsAtPos 在极端光标位置可能抛错，忽略即可，不影响写作 */
      }
    };

    const handleSelectionUpdate = () => {
      syncFocusBlock();
      if (typewriter) scrollCaretToViewport();
    };

    syncFocusBlock();
    if (typewriter) scrollCaretToViewport();
    editor.on("selectionUpdate", handleSelectionUpdate);
    return () => {
      editor.off("selectionUpdate", handleSelectionUpdate);
      clearFocusBlock();
    };
  }, [editor, typewriter, focusParagraph]);

  // Ctrl/⌘+F 打开查找替换、Esc 关闭。
  // useHotkeys 会过滤输入控件内的按键，查找是全局能力，所以在捕获阶段单独监听，
  // 并 stopPropagation 抢在 Workbench 的 Esc（退出沉浸）等快捷键之前处理。
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        event.stopPropagation();
        setFindOpen(true);
        setFindRequest((value) => value + 1);
        return;
      }
      if (event.isComposing) return;
      if (findOpen && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setFindOpen(false);
        editor?.commands.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [findOpen, editor]);

  // 排版设置全部走 CSS 变量 + 内联样式：设置页改动即时生效，无需重挂编辑器
  const styleVars = {
    "--prose-size": `${fontSize}px`,
    "--prose-leading": String(lineHeight),
    "--prose-indent": firstLineIndent ? "2em" : "0",
    "--prose-weight": String(fontWeight),
    "--prose-tracking": `${letterSpacing}em`,
    "--prose-para-gap": `${paragraphSpacing}px`,
  } as React.CSSProperties;

  // 阅读宽度 0 = 自适应：不写 maxWidth，让正文铺满可用宽度（仍保留内边距）
  // 页边距来自设置，但以容器宽度的 10% 为上限：窄屏（如 1024 三栏展开）时
  // 不会被 64px 的固定边距挤成一条缝，宽屏仍按设置值渲染
  const horizontalPadding = `max(16px, min(${pagePaddingX}px, 10%))`;
  const pageStyle: React.CSSProperties = {
    maxWidth: maxContentWidth > 0 ? `${maxContentWidth}px` : undefined,
    paddingLeft: horizontalPadding,
    paddingRight: horizontalPadding,
    paddingTop: pagePaddingY,
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-paper" style={styleVars}>
      {/* 专注段落样式内联注入：globals.css 不在本次改动范围 */}
      <style>{FOCUS_PARAGRAPH_CSS}</style>
      {findOpen && !pendingReview ? (
        <FindReplaceBar
          editor={editor}
          open
          focusRequest={findRequest}
          onClose={() => setFindOpen(false)}
          className={immersive ? "bottom-14" : showStatusBar ? "bottom-12" : "bottom-3"}
        />
      ) : null}
      {immersive ? (
        <div className="absolute right-3 top-3 z-20 flex items-center gap-2">
          <SaveButton onSave={onSave} saving={saveState === "saving"} />
          <Tooltip label={tr("打开 AI 助手（Alt+J）")} side="left">
            <IconButton label={tr("打开 AI 助手")} onClick={onAskAi} className="border-line bg-surface/90 text-accent shadow-xs backdrop-blur hover:bg-surface">
              <MessagesSquare className="size-4" />
            </IconButton>
          </Tooltip>
          <Tooltip label={tr("退出沉浸")} side="left">
            <IconButton
              label={tr("退出沉浸")}
              onClick={onExitImmersive}
              className="border-line bg-surface/90 text-ink shadow-xs backdrop-blur hover:bg-surface"
            >
              <Minimize2 className="size-4" />
            </IconButton>
          </Tooltip>
        </div>
      ) : null}
      <div ref={scrollRef} data-prose-scroll className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        <div
          className="mx-auto w-full pb-24 sm:pb-32"
          style={pageStyle}
          data-inline-hints={showInlineHints ? "on" : "off"}
        >
          {!pendingReview ? <>
          <div className="flex items-baseline gap-3">
            {chapterNumber === undefined ? null : (
              <span className="shrink-0 text-sm tabular-nums text-ink-3" title={tr("全书第 {n} 章", { n: chapterNumber })}>
                {chapterNumber}
              </span>
            )}
            <input
              value={title}
              onChange={(event) => onTitleChange(event.target.value)}
              placeholder={tr("未命名章节")}
              aria-label={tr("章节标题")}
              className={cn(
                "min-w-0 flex-1 border-0 bg-transparent font-serif text-[26px] font-semibold leading-tight tracking-wide text-ink sm:text-[30px]",
                "outline-none placeholder:text-ink-4",
                immersive && "text-center",
              )}
            />
          </div>

          {immersive ? (
            <div className="mb-8 mt-3 flex items-center justify-center gap-3 text-[11.5px] text-ink-4">
              <span className="tabular-nums">{tr("{words} 字", { words: formatWords(wordCount) })}</span>
              <span className="size-1 rounded-full bg-line" aria-hidden />
              <SaveIndicator state={saveState} lastSavedAt={lastSavedAt} showIdle={false} />
            </div>
          ) : (
            <div className="mb-7 mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line/70 pb-3">
              <StatusMenu status={status} onChange={onStatusChange} />
              <span className="text-[11.5px] tabular-nums text-ink-4">{tr("{words} 字", { words: formatWords(wordCount) })}</span>
              {updatedAt ? (
                <span className="text-[11.5px] text-ink-4">{tr("更新于 {date}", { date: formatDateTime(updatedAt) })}</span>
              ) : null}
            </div>
          )}

          {/* AI 任务收进格式工具栏的一个下拉入口。 */}
          {!immersive ? <FormatToolbar editor={editor} className="sticky top-0 z-20 mb-6 border-b border-line/70 bg-paper py-2">{aiBar}</FormatToolbar> : null}
          </> : null}

          {editor ? (
            <>
              {review && pendingReview?<AgentReview key={`${review.run.id}:${review.changeId}`} run={review.run} changeId={review.changeId} onTarget={onReviewTarget} onClose={onCloseReview||(()=>{})}/>:null}
              <div className={pendingReview?"hidden":""}><EditorContent editor={editor} /></div>
              <Sheet open={Boolean(review && !pendingReview)} onClose={onCloseReview || (()=>{})} title={tr("历史改动对比")} width={760}>
                {review && !pendingReview?<div className="p-5"><AgentReview key={`${review.run.id}:${review.changeId}`} run={review.run} changeId={review.changeId} onClose={onCloseReview||(()=>{})}/></div>:null}
              </Sheet>
            </>
          ) : (
            <div className="space-y-2.5 pt-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-11/12" />
              <Skeleton className="h-4 w-4/5" />
            </div>
          )}
        </div>
      </div>

      {/* 伴写失败：常驻一条可读的错误，直到关掉或下一次接上 */}
      {companionError ? (
        <div className="flex items-start gap-2 border-t border-line bg-surface-2 px-4 py-2 text-[12px]">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-danger" />
          <div className="min-w-0 flex-1">
            <div className="font-medium text-ink">{tr("伴写没有接上")}</div>
            <div className="break-words text-ink-3">{companionError}</div>
          </div>
          <button
            type="button"
            onClick={() => setCompanionError(null)}
            className="shrink-0 rounded p-0.5 text-ink-3 hover:text-ink"
            aria-label={tr("关闭")}
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}

      {companionState ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-14 z-10 flex justify-center">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] shadow-xs backdrop-blur",
              companionState.phase === "ready"
                ? "border-accent/30 bg-accent-soft/80 text-accent"
                : "border-line bg-surface/90 text-ink-3",
            )}
            role="status"
          >
            <span className={cn("size-1.5 rounded-full", companionState.phase === "ready" ? "bg-accent" : "animate-pulse bg-ink-4")} aria-hidden />
            {companionState.phase === "ready"
              ? tr("伴写已就绪：{model}", { model: companionState.model ?? "" })
              : tr("模型准备中…")}
          </span>
        </div>
      ) : null}

      {/* 底部状态条：非沉浸模式 */}
      {pendingReview ? null : immersive ? (
        <div className="pointer-events-none absolute bottom-4 right-4 flex items-center gap-2">
          <span className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-line bg-surface/85 px-3 py-1.5 text-[11px] text-ink-3 shadow-xs backdrop-blur">
            <span className="tabular-nums">{tr("{words} 字", { words: formatWords(wordCount) })}</span>
            <span className="size-1 rounded-full bg-line" aria-hidden />
            <SaveIndicator state={saveState} lastSavedAt={lastSavedAt} showIdle={false} />
            <span className="size-1 rounded-full bg-line" aria-hidden />
            <button
              type="button"
              onClick={onExitImmersive}
              className="inline-flex items-center gap-1 text-accent transition-opacity hover:opacity-80"
            >
              <Minimize2 className="size-3.5" />
              {tr("退出沉浸")}
            </button>
          </span>
        </div>
      ) : showStatusBar ? (
        <EditorStatusBar
          wordCount={wordCount}
          paragraphCount={paragraphCount}
          selection={selection}
          saveState={saveState}
          lastSavedAt={lastSavedAt}
          typewriter={typewriter}
          focusParagraph={focusParagraph}
          onToggleTypewriter={() => setTypewriter((prev) => !prev)}
          onToggleFocusParagraph={() => setFocusParagraph((prev) => !prev)}
        />
      ) : null}

      <SelectionToolbar editor={editor} selection={selection} onAskAi={onAskAi} onSaveFragment={saveSelectionAsFragment} />
    </div>
  );
}
