"use client";

import * as React from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { BlockIds } from "@/components/editor/block-ids";
import { GhostText, currentGhost } from "@/components/editor/ghost-text";
import { useCompanionSettings } from "@/lib/ui/companion-store";
import { apiDelete, apiGet, apiPatch, apiPost, notifyDataChanged, requestCompletion, useApi, useDataChanged } from "@/lib/client/api";
import Placeholder from "@tiptap/extension-placeholder";
import CharacterCount from "@tiptap/extension-character-count";
import Highlight from "@tiptap/extension-highlight";
import {
  AlertTriangle,
  ClipboardPaste,
  Copy,
  TextSelect,
  MessagesSquare,
  Minimize2,
  Redo2,
  Scissors,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import { ContextMenu, IconButton, Sheet, Skeleton, Tooltip, useToast, type DropdownItem } from "@/components/ui/kit";
import { setCompanionStatus } from "@/lib/ui/companion-status-store";
import { handToAssistant } from "@/lib/editor/hand-off";
import { PolishDialog } from "@/components/ai/PolishDialog";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn, countWords, formatDateTime, formatWords } from "@/lib/ui/cn";
import { useT } from "@/lib/i18n";
import { useLocalStorageState } from "@/lib/ui/hooks";
import type { ChapterStatus, Material } from "@/lib/types";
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
import { ChapterMaterials } from "./ChapterMaterials";
import { MaterialBlock } from "./extensions/MaterialBlock";
import { DocumentBlock } from "./extensions/DocumentBlock";
import type { GraphNode, GraphPayload } from "@/lib/db/graph";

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
  /** 标题输入框占位与无障碍名称（素材页与章节页共用本组件） */
  titlePlaceholder?: string;
  titleAriaLabel?: string;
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
  /** 素材页等没有章节 AI 的场景关闭选区/右键里的 AI 入口 */
  aiEnabled?: boolean;
  onTitleChange: (title: string) => void;
  onContentChange: (html: string, wordCount: number) => void;
  onStatusChange: (status: ChapterStatus) => void;
  onEditorReady: (editor: Editor | null, chapterId: string | null) => void;
  onSelectionChange: (selection: SelectionInfo) => void;
  onAskAi: () => void;
  /** 素材页等场景：接管右键「AI 润色」，由上层决定把结果写回哪里 */
  onAiPolish?: (selection: SelectionInfo) => void;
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
/** 把素材的纯文本转成安全的段落 HTML，供插入正文。 */
export function plainTextToHtml(text: string): string {
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return text
    .split(/\n{2,}/)
    .map((block) => `<p>${escape(block).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

export function EditorCanvas(props: EditorCanvasProps) {
  const {
    novelId,
    chapterId,
    chapterPositions,
    initialContent,
    title,
    titlePlaceholder,
    titleAriaLabel,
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
    aiEnabled = true,
    onTitleChange,
    onContentChange,
    onStatusChange,
    onEditorReady,
    onSelectionChange,
    onAskAi,
    onAiPolish,
    onExitImmersive,
    onSave,
    companion = false,
    aiBar,
    review,
    onCloseReview,
  onReviewTarget,
  } = props;

  const tr = useT();
  const router = useRouter();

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
      MaterialBlock,
      DocumentBlock,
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

  /* ---------------- 右键菜单 ---------------- */
  const [menuPoint, setMenuPoint] = React.useState<{ x: number; y: number } | null>(null);
  const [menuSelection, setMenuSelection] = React.useState("");
  const [polishOpen, setPolishOpen] = React.useState(false);

  /* ---------------- 本章素材（画布连线接入） ---------------- */
  const graphApi = useApi<GraphPayload>(`/api/novels/${novelId}/graph`);
  useDataChanged(() => void graphApi.refresh(), ["graph"]);
  const [materialBusy, setMaterialBusy] = React.useState<string | null>(null);

  const chapterGraphNode = React.useMemo(
    () => (graphApi.data?.nodes ?? []).find((node) => node.kind === "chapter" && node.refId === chapterId) ?? null,
    [graphApi.data, chapterId],
  );
  const materialChain = React.useMemo<GraphNode[]>(() => {
    const nodes = graphApi.data?.nodes ?? [];
    const edges = graphApi.data?.edges ?? [];
    if (!chapterGraphNode) return [];
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const incoming = new Map<string, string>();
    for (const edge of edges) {
      if (edge.kind === "order") incoming.set(edge.to, edge.from);
    }
    const chain: GraphNode[] = [];
    const seen = new Set<string>();
    let cursor = incoming.get(chapterGraphNode.id);
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const node = byId.get(cursor);
      if (!node) break;
      if (node.kind === "fragment" || node.kind === "note") chain.push(node);
      cursor = incoming.get(node.id);
    }
    return chain.reverse();
  }, [graphApi.data, chapterGraphNode]);

  /** 以当前可见顺序重写「素材链 → 本章」的顺序线，其他连线不动。 */
  const rewireMaterialChain = React.useCallback(
    async (kept: GraphNode[]) => {
      if (!chapterGraphNode) return;
      const ids = new Set([...materialChain.map((item) => item.id), ...kept.map((item) => item.id), chapterGraphNode.id]);
      for (const edge of graphApi.data?.edges ?? []) {
        if (edge.kind !== "order" || !ids.has(edge.from) || !ids.has(edge.to)) continue;
        await apiDelete(`/api/nodes/edges/${edge.id}`);
      }
      for (let index = 0; index < kept.length; index += 1) {
        const to = index + 1 < kept.length ? kept[index + 1].id : chapterGraphNode.id;
        await apiPost("/api/nodes/edges", { novelId, from: kept[index].id, to, kind: "order" });
      }
      await graphApi.refresh();
      notifyDataChanged("graph");
    },
    [chapterGraphNode, graphApi, materialChain, novelId],
  );

  // 以正文里的素材块为准自愈旧数据：早期版本可能把章节→素材的方向画反，或插入时删掉了连线。
  const healedOrderRef = React.useRef<string>("");
  React.useEffect(() => {
    if (!editor || !chapterGraphNode) return;
    const ids: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === "materialBlock") ids.push(String(node.attrs.materialId ?? ""));
    });
    if (ids.length === 0) return;
    const key = ids.join(",");
    if (healedOrderRef.current === key) return;
    const nodes = graphApi.data?.nodes ?? [];
    const byMaterial = new Map(nodes.filter((node) => node.refKind === "material").map((node) => [node.refId ?? "", node]));
    const ordered = ids.map((id) => byMaterial.get(id)).filter((node): node is GraphNode => Boolean(node));
    if (ordered.length === 0) return;
    const current = materialChain.map((item) => item.refId ?? item.id);
    const same = ids.every((id, index) => current[index] === id);
    healedOrderRef.current = key;
    if (same) return;
    const rest = materialChain.filter((item) => !ids.includes(item.refId ?? item.id));
    void rewireMaterialChain([...ordered, ...rest]).catch(() => {
      healedOrderRef.current = "";
    });
  }, [editor, chapterGraphNode, graphApi.data, materialChain, rewireMaterialChain]);

  // 素材块在正文里换序后，按新的先后重连画布；没写进正文的素材保留在链尾。
  React.useEffect(() => {
    const handler = (event: Event) => {
      const ids = (event as CustomEvent<{ ids?: string[] }>).detail?.ids ?? [];
      if (ids.length === 0) return;
      const byMaterial = new Map(materialChain.map((item) => [item.refId ?? item.id, item]));
      const ordered = ids.map((id) => byMaterial.get(id)).filter((node): node is GraphNode => Boolean(node));
      const rest = materialChain.filter((item) => !ids.includes(item.refId ?? item.id));
      if (ordered.length === 0) return;
      void rewireMaterialChain([...ordered, ...rest]);
    };
    window.addEventListener("clio:material-order", handler);
    return () => window.removeEventListener("clio:material-order", handler);
  }, [materialChain, rewireMaterialChain]);

  const moveMaterial = React.useCallback(
    async (id: string, direction: -1 | 1) => {
      const pending = materialChain.filter((item) => item.status !== "used");
      const pendingIndex = pending.findIndex((item) => item.id === id);
      const neighbor = pending[pendingIndex + direction];
      if (pendingIndex < 0 || !neighbor) return;
      const next = [...materialChain];
      const index = next.findIndex((item) => item.id === id);
      const nextIndex = next.findIndex((item) => item.id === neighbor.id);
      [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
      setMaterialBusy(id);
      try {
        await rewireMaterialChain(next);
      } catch (error) {
        toast({ title: tr("调整顺序失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
      } finally {
        setMaterialBusy(null);
      }
    },
    [materialChain, rewireMaterialChain, toast, tr],
  );

  const insertMaterial = React.useCallback(
    async (id: string) => {
      if (!editor) return;
      const item = materialChain.find((material) => material.id === id);
      if (!item) return;
      setMaterialBusy(id);
      try {
        let section: string;
        if (item.refKind === "material" && item.refId) {
          const material = await apiGet<Material>(`/api/materials/${item.refId}`);
          const title = material.title.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
          section = `<section data-material-id="${material.id}" data-material-title="${title}">${material.content || "<p></p>"}</section>`;
        } else {
          section = plainTextToHtml((item.body ?? "").trim());
        }
        editor.chain().focus("end").insertContent(section).run();
        await apiPatch(`/api/nodes/${id}`, { status: "used" });
        const ids: string[] = [];
        editor.state.doc.descendants((node) => {
          if (node.type.name === "materialBlock") ids.push(String(node.attrs.materialId ?? ""));
        });
        window.dispatchEvent(new CustomEvent("clio:material-order", { detail: { ids } }));
        toast({ title: tr("素材已写入正文，之后会与素材池同步"), tone: "success" });
      } catch (error) {
        toast({ title: tr("写入正文失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
      } finally {
        setMaterialBusy(null);
      }
    },
    [editor, materialChain, rewireMaterialChain, toast, tr],
  );

  const detachMaterial = React.useCallback(
    async (id: string) => {
      const item = materialChain.find((material) => material.id === id);
      setMaterialBusy(id);
      try {
        if (editor && item?.refKind === "material" && item.refId) {
          const ranges: { from: number; to: number }[] = [];
          editor.state.doc.descendants((node, pos) => {
            if (node.type.name === "materialBlock" && node.attrs.materialId === item.refId) {
              ranges.push({ from: pos, to: pos + node.nodeSize });
            }
          });
          for (const range of ranges.reverse()) editor.chain().deleteRange(range).run();
        }
        const ids: string[] = [];
        editor?.state.doc.descendants((node) => {
          if (node.type.name === "materialBlock") ids.push(String(node.attrs.materialId ?? ""));
        });
        window.dispatchEvent(new CustomEvent("clio:material-order", { detail: { ids } }));
        toast({ title: tr("已从本章移除，素材本身保留在素材池") });
      } catch (error) {
        toast({ title: tr("移除失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
      } finally {
        setMaterialBusy(null);
      }
    },
    [editor, materialChain, rewireMaterialChain, toast, tr],
  );

  const openMaterial = React.useCallback(
    async (id: string) => {
      const item = materialChain.find((material) => material.id === id);
      if (!item?.refId) return;
      onSave();
      await new Promise((resolve) => window.setTimeout(resolve, 120));
      router.push(`/editor/${novelId}?materialId=${item.refId}${chapterId ? `&chapterId=${chapterId}` : ""}`);
    },
    [chapterId, materialChain, novelId, onSave, router],
  );

  const openContextMenu = React.useCallback(
    (event: React.MouseEvent) => {
      if (!editor) return;
      event.preventDefault();
      setMenuSelection(readSelection(editor).text);
      setMenuPoint({ x: event.clientX, y: event.clientY });
    },
    [editor],
  );
  const closeContextMenu = React.useCallback(() => setMenuPoint(null), []);

  const copyToClipboard = React.useCallback(async (text: string): Promise<boolean> => {
    if (!text) return false;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* 剪贴板权限被拒时退回 execCommand */
    }
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand("copy");
      area.remove();
      return copied;
    } catch {
      return false;
    }
  }, []);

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
  const [companionRetry, setCompanionRetry] = React.useState(0);
  /** 模型状态提示：加载中 / 已就绪（显示几秒后自动收起） */
  const [companionState, setCompanionState] = React.useState<{ phase: "loading" | "ready"; model?: string } | null>(null);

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
      setCompanionState(null);
      setCompanionStatus({ phase: "off" });
      // 开关关着时不做任何请求，但留一条日志，排查「没反应」时能立刻看出是关掉了。
      void apiPost("/api/diagnostics/log", {
        level: "info",
        scope: "companion",
        message: "伴写开关关闭（顶栏羽毛或 Alt+B 可重新开启）",
      }).catch(() => undefined);
      return;
    }
    setCompanionStatus({ phase: "waiting" });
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
      setCompanionState({ phase: "loading" });
      setCompanionStatus({ phase: "loading" });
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
        setCompanionStatus({ phase: "ready", model: result.model || result.provider });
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
        if (disposed || inFlight?.signal.aborted) return;
        // 出错后歇 15 秒再试，避免每 1.5 秒重复请求同一个坏配置。
        retryAfter = Date.now() + 15000;
        if (companionErrorShown.current) return;
        companionErrorShown.current = true;
        const message = error instanceof Error && error.message ? error.message : tr("未知错误");
        setCompanionError(message);
        setCompanionStatus({ phase: "error", message, action: "settings" });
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
      window.clearInterval(timer);
      editor.off("update", onEdit);
    };
  }, [editor, companion, chapterId, novelId, companionSettings, tr, companionRetry]);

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

  // 撤销 / 重做：在编辑器内显式接管，避免被外层快捷键或浏览器吞掉。
  React.useEffect(() => {
    if (!editor) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.altKey) return;
      if (!(event.metaKey || event.ctrlKey)) return;
      const target = event.target as Node | null;
      if (!target || !editor.view.dom.contains(target)) return;
      const key = event.key.toLowerCase();
      if (key === "z") {
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) editor.commands.redo();
        else editor.commands.undo();
      } else if (key === "y") {
        event.preventDefault();
        event.stopPropagation();
        editor.commands.redo();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [editor]);

  const modKey = React.useMemo(
    () => (typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform) ? "⌘" : "Ctrl+"),
    [],
  );

  const retryCompanion = React.useCallback(() => {
    companionErrorShown.current = false;
    setCompanionError(null);
    setCompanionStatus({ phase: "waiting" });
    setCompanionRetry((value) => value + 1);
  }, []);

  const describeCompanionError = React.useCallback(
    (message: string): string => {
      if (/还没有可用的 AI 模型|还没有配置模型|未配置模型|未填写模型/.test(message)) return tr("模型未配置");
      if (/鉴权|API Key|401|403/i.test(message)) return tr("模型鉴权失败");
      if (/超时|timeout|timed out|ETIMEDOUT/i.test(message)) return tr("模型响应超时");
      if (/连接|连不上|network|fetch|ECONN|ENOTFOUND|暂时不可用|502|503/i.test(message)) return tr("模型连接失败");
      return tr("伴写没有接上");
    },
    [tr],
  );

  const menuItems = React.useMemo<DropdownItem[]>(() => {
    if (!editor) return [];
    const text = menuSelection.trim();
    const insert = (value: string) => editor.chain().focus().insertContent(value).run();
    return [
      {
        label: tr("剪切"),
        icon: <Scissors className="size-3.5" />,
        hint: `${modKey}X`,
        disabled: !text,
        onSelect: () => {
          void copyToClipboard(text).then((copied) => {
            if (copied) editor.chain().focus().deleteSelection().run();
          });
        },
      },
      {
        label: tr("复制"),
        icon: <Copy className="size-3.5" />,
        hint: `${modKey}C`,
        disabled: !text,
        onSelect: () => {
          void copyToClipboard(text);
        },
      },
      {
        label: tr("粘贴"),
        icon: <ClipboardPaste className="size-3.5" />,
        hint: `${modKey}V`,
        onSelect: () => {
          void (async () => {
            try {
              const value = (await navigator.clipboard?.readText()) ?? "";
              if (!value) {
                toast({ title: tr("剪贴板里没有可粘贴的文字"), tone: "error" });
                return;
              }
              insert(value);
            } catch {
              toast({
                title: tr("无法读取剪贴板"),
                description: tr("浏览器不允许读取剪贴板，请按 Ctrl/Cmd+V 粘贴。"),
                tone: "error",
              });
            }
          })();
        },
      },
      {
        label: tr("全选"),
        icon: <TextSelect className="size-3.5" />,
        hint: `${modKey}A`,
        onSelect: () => editor.chain().focus().selectAll().run(),
      },
      { separator: true },
      {
        label: tr("撤销"),
        icon: <Undo2 className="size-3.5" />,
        hint: `${modKey}Z`,
        disabled: !editor.can().undo(),
        onSelect: () => editor.chain().focus().undo().run(),
      },
      {
        label: tr("重做"),
        icon: <Redo2 className="size-3.5" />,
        hint: `${modKey}⇧Z`,
        disabled: !editor.can().redo(),
        onSelect: () => editor.chain().focus().redo().run(),
      },
      ...(aiEnabled
        ? [
            { separator: true } as const,
            {
              label: tr("AI 润色"),
              icon: <Sparkles className="size-3.5" />,
              disabled: !text,
              onSelect: () => {
                if (!text) return;
                if (onAiPolish) onAiPolish(readSelection(editor));
                else setPolishOpen(true);
              },
            },
          ]
        : []),
    ];
  }, [aiEnabled, editor, onAiPolish, menuSelection, modKey, tr, copyToClipboard, toast, chapterId, menuPoint]);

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
              placeholder={titlePlaceholder ?? tr("未命名章节")}
              aria-label={titleAriaLabel ?? tr("章节标题")}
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

          {!immersive ? (
            <ChapterMaterials
              items={materialChain.filter((item) => item.status !== "used")}
              busyId={materialBusy}
              onMove={(id, direction) => void moveMaterial(id, direction)}
              onInsert={(id) => void insertMaterial(id)}
              onDetach={(id) => void detachMaterial(id)}
              onOpen={(id) => void openMaterial(id)}
            />
          ) : null}

          {/* AI 任务收进格式工具栏的一个下拉入口。 */}
          {!immersive ? <FormatToolbar editor={editor} className="sticky top-0 z-20 mb-6 border-b border-line/70 bg-paper py-2">{aiBar}</FormatToolbar> : null}
          </> : null}

          {editor ? (
            <>
              {review && pendingReview?<AgentReview key={`${review.run.id}:${review.changeId}`} run={review.run} changeId={review.changeId} onTarget={onReviewTarget} onClose={onCloseReview||(()=>{})}/>:null}
              <div className={pendingReview?"hidden":""} onContextMenu={openContextMenu}><EditorContent editor={editor} /></div>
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
            <div className="font-medium text-ink">{describeCompanionError(companionError)}</div>
            <div className="break-words text-ink-3">{companionError}</div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={retryCompanion}
              className="rounded border border-line px-2 py-0.5 text-[11.5px] text-ink-2 transition-colors hover:bg-surface"
            >
              {tr("重试")}
            </button>
            <Link
              href="/settings"
              className="rounded border border-line px-2 py-0.5 text-[11.5px] text-accent transition-colors hover:bg-accent-soft"
            >
              {tr("模型设置")}
            </Link>
            <button
              type="button"
              onClick={() => setCompanionError(null)}
              className="rounded p-0.5 text-ink-3 hover:text-ink"
              aria-label={tr("关闭")}
            >
              <X className="size-3.5" />
            </button>
          </div>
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
              : tr("模型准备中…（首次加载可能要几秒）")}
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

      <SelectionToolbar editor={editor} selection={selection} onAskAi={onAskAi} showAi={aiEnabled} onSaveFragment={saveSelectionAsFragment} />
      <ContextMenu point={menuPoint} items={menuItems} width={220} onClose={closeContextMenu} />
      {aiEnabled && !onAiPolish ? (
        <PolishDialog open={polishOpen} selection={menuSelection} chapterId={chapterId} onClose={() => setPolishOpen(false)} />
      ) : null}
    </div>
  );
}
