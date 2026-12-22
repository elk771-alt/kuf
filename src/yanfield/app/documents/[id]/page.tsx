"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyleKit } from "@tiptap/extension-text-style";
import { ArrowLeft, ChevronDown, Download, Feather, FileText, FolderDown, Link2, Printer, RefreshCw, Sparkles, TriangleAlert } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { DocumentAiPanel } from "@/components/documents/DocumentAiPanel";
import { DocumentFormattingToolbar } from "@/components/documents/DocumentFormattingToolbar";
import { InsertDocumentDialog } from "@/components/documents/InsertDocumentDialog";
import { SelectionToolbar } from "@/components/editor/SelectionToolbar";
import { GhostText, currentGhost } from "@/components/editor/ghost-text";
import { Button, Dropdown, useToast } from "@/components/ui/kit";
import { apiGet, apiPatch, apiPost, apiUrl, notifyDataChanged, requestDocumentCompletion, useApi } from "@/lib/client/api";
import { EditorBridgeProvider } from "@/lib/editor/bridge";
import { useEditorBridgeValue } from "@/lib/editor/useEditorBridgeValue";
import type { SelectionInfo } from "@/lib/editor/types";
import { useT } from "@/lib/i18n";
import { saveCompanion, useCompanionSettings } from "@/lib/ui/companion-store";
import { countWords } from "@/lib/ui/cn";
import type { DocumentFile } from "@/lib/types";

type SaveState = "saved" | "dirty" | "saving" | "error";

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function downloadName(disposition: string | null, fallback: string): string {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? "")?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      /* fall through to the ASCII filename */
    }
  }
  return /filename="([^"]+)"/i.exec(disposition ?? "")?.[1] ?? fallback;
}

function escapePrintHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function DocumentEditor({ initial }: { initial: DocumentFile }) {
  const tr = useT();
  const router = useRouter();
  const { toast } = useToast();
  const [title, setTitle] = React.useState(initial.title);
  const [wordCount, setWordCount] = React.useState(initial.wordCount);
  const [embedCount, setEmbedCount] = React.useState(initial.embedCount);
  const [saveState, setSaveState] = React.useState<SaveState>("saved");
  const [saveError, setSaveError] = React.useState("");
  const [reloading, setReloading] = React.useState(false);
  const [insertOpen, setInsertOpen] = React.useState(false);
  const [selection, setSelection] = React.useState<SelectionInfo>({ text: "", from: 0, to: 0, empty: true });
  const [aiOpen, setAiOpen] = React.useState(false);
  const [aiFocusSignal, setAiFocusSignal] = React.useState(0);
  const [fileBusy, setFileBusy] = React.useState<"store" | "md" | "txt" | "docx" | "print" | null>(null);
  const companionSettings = useCompanionSettings();

  const titleRef = React.useRef(initial.title);
  const contentRef = React.useRef(initial.content);
  const updatedAtRef = React.useRef(initial.updatedAt);
  const lastSavedRef = React.useRef({ title: initial.title, content: initial.content });
  const timerRef = React.useRef<number | null>(null);
  const chainRef = React.useRef<Promise<void>>(Promise.resolve());
  const mountedRef = React.useRef(true);
  const flushRef = React.useRef<() => Promise<void>>(async () => {});

  const flush = React.useCallback(async (): Promise<void> => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const run = async () => {
      const payload = {
        title: titleRef.current.trim() || "未命名文档",
        content: contentRef.current,
      };
      if (payload.title === lastSavedRef.current.title && payload.content === lastSavedRef.current.content) {
        if (mountedRef.current) setSaveState("saved");
        return;
      }
      if (mountedRef.current) {
        setSaveState("saving");
        setSaveError("");
      }
      try {
        const updated = await apiPatch<DocumentFile>(`/api/documents/${initial.id}`, {
          ...payload,
          expectedUpdatedAt: updatedAtRef.current,
        });
        updatedAtRef.current = updated.updatedAt;
        lastSavedRef.current = payload;
        if (mountedRef.current) {
          setWordCount(updated.wordCount);
          setEmbedCount(updated.embedCount);
          const unchanged =
            (titleRef.current.trim() || "未命名文档") === payload.title && contentRef.current === payload.content;
          setSaveState(unchanged ? "saved" : "dirty");
          if (!unchanged) window.setTimeout(() => void flushRef.current(), 0);
        }
        notifyDataChanged("documents");
        notifyDataChanged("chapters");
      } catch (cause) {
        if (mountedRef.current) {
          setSaveState("error");
          setSaveError(errorMessage(cause));
        }
      }
    };
    chainRef.current = chainRef.current.then(run).catch(() => {});
    return chainRef.current;
  }, [initial.id]);
  flushRef.current = flush;

  /** 文件操作必须用数据库里的最新内容，不能在还有未保存修改或保存失败时写出旧稿。 */
  const savedForFileAction = React.useCallback(async (): Promise<boolean> => {
    await flush();
    const currentTitle = titleRef.current.trim() || "未命名文档";
    if (currentTitle === lastSavedRef.current.title && contentRef.current === lastSavedRef.current.content) return true;
    toast({
      title: tr("文档还没保存好"),
      description: tr("请先处理保存错误，再存储或导出文件。"),
      tone: "error",
    });
    return false;
  }, [flush, toast, tr]);

  const scheduleSave = React.useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void flushRef.current();
    }, 800);
  }, []);

  const extensions = React.useMemo(
    () => [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      TextStyleKit,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Highlight,
      Placeholder.configure({ placeholder: tr("开始写这篇文档……") }),
      GhostText,
    ],
    [tr],
  );

  const editor = useEditor({
    immediatelyRender: false,
    extensions,
    content: initial.content || "<p></p>",
    editorProps: {
      attributes: {
        class: "prose-paper min-h-[56vh] max-w-none outline-none",
        spellcheck: "false",
        "aria-label": tr("文档正文"),
      },
    },
    onUpdate: ({ editor: instance }) => {
      const html = instance.getHTML();
      contentRef.current = html;
      setWordCount(countWords(html));
      setSaveState("dirty");
      scheduleSave();
    },
    onSelectionUpdate: ({ editor: instance }) => {
      const { from, to, empty } = instance.state.selection;
      setSelection({
        text: empty ? "" : instance.state.doc.textBetween(from, to, "\n"),
        from,
        to,
        empty,
      });
    },
  });

  const bridge = useEditorBridgeValue(editor);
  const getAiDocumentText = React.useCallback(
    () => editor?.getText({ blockSeparator: "\n\n" }) ?? "",
    [editor],
  );

  const askAi = React.useCallback(() => {
    setAiOpen(true);
    setAiFocusSignal((value) => value + 1);
  }, []);

  const toggleCompanion = React.useCallback(() => {
    const next = saveCompanion({ enabled: !companionSettings.enabled });
    toast({ title: next.enabled ? tr("已开启行内伴写") : tr("已关闭行内伴写") });
  }, [companionSettings.enabled, toast, tr]);

  // 和书稿编辑器一样，Alt+B 可直接开关伴写，不必先打开 AI 面板。
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.key.toLowerCase() !== "b") return;
      event.preventDefault();
      toggleCompanion();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleCompanion]);

  // 与书稿编辑器沿用同一套伴写行为：停笔后只在光标位于段尾时请求，Tab 接受、Esc 忽略，继续输入即消失。
  React.useEffect(() => {
    if (!editor) return;
    if (!companionSettings.enabled) {
      editor.commands.clearGhost();
      return;
    }
    let disposed = false;
    let inFlight: AbortController | null = null;
    let lastEditAt = Date.now();
    let retryAfter = 0;
    let errorShown = false;
    const onEdit = () => {
      lastEditAt = Date.now();
      editor.commands.clearGhost();
    };
    editor.on("update", onEdit);
    const tick = async () => {
      if (disposed || editor.isDestroyed || inFlight) return;
      if (Date.now() < retryAfter || editor.view.composing) return;
      if (currentGhost(editor)) return;
      const current = editor.state.selection;
      if (!current.empty) return;
      if (current.$from.parentOffset < current.$from.parent.content.size) return;
      if (Date.now() - lastEditAt < companionSettings.pauseMs) return;
      const from = Math.max(1, current.from - companionSettings.contextChars);
      const tail = editor.state.doc.textBetween(from, current.from, "\n");
      if (tail.trim().length < 12) return;
      inFlight = new AbortController();
      try {
        const result = await requestDocumentCompletion(initial.id, {
          tail,
          maxChars: companionSettings.suggestionChars,
          style: companionSettings.style,
          customStyle: companionSettings.customStyle,
        }, inFlight.signal);
        if (disposed || editor.isDestroyed) return;
        const latest = editor.state.selection;
        if (result.text && latest.empty && latest.$from.parentOffset >= latest.$from.parent.content.size && !currentGhost(editor)) {
          editor.commands.showGhost(result.text);
        }
        errorShown = false;
      } catch (cause) {
        if (disposed || inFlight.signal.aborted) return;
        retryAfter = Date.now() + 15000;
        if (errorShown) return;
        errorShown = true;
        toast({
          title: tr("伴写没有接上"),
          description: cause instanceof Error ? cause.message : String(cause),
          tone: "error",
          duration: 8000,
        });
      } finally {
        inFlight = null;
      }
    };
    const timer = window.setInterval(() => void tick(), 400);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      editor.off("update", onEdit);
    };
  }, [companionSettings, editor, initial.id, toast, tr]);

  React.useEffect(() => {
    mountedRef.current = true;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      const hasPending =
        (titleRef.current.trim() || "未命名文档") !== lastSavedRef.current.title ||
        contentRef.current !== lastSavedRef.current.content;
      if (!hasPending) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      mountedRef.current = false;
      window.removeEventListener("beforeunload", handleBeforeUnload);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      void flushRef.current();
    };
  }, []);

  const changeTitle = (value: string) => {
    titleRef.current = value;
    setTitle(value);
    setSaveState("dirty");
    scheduleSave();
  };

  const reload = async () => {
    if (reloading) return;
    setReloading(true);
    try {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      await chainRef.current;
      const latest = await apiGet<DocumentFile>(`/api/documents/${initial.id}`);
      titleRef.current = latest.title;
      contentRef.current = latest.content;
      updatedAtRef.current = latest.updatedAt;
      lastSavedRef.current = { title: latest.title, content: latest.content };
      setTitle(latest.title);
      setWordCount(latest.wordCount);
      setEmbedCount(latest.embedCount);
      setSaveState("saved");
      setSaveError("");
      editor?.commands.setContent(latest.content || "<p></p>", { emitUpdate: false });
      toast({ title: tr("已载入最新文档") });
    } catch (cause) {
      setSaveState("error");
      setSaveError(errorMessage(cause));
    } finally {
      setReloading(false);
    }
  };

  const openInsert = async () => {
    await flush();
    setInsertOpen(true);
  };

  const storeToFile = async () => {
    if (fileBusy) return;
    setFileBusy("store");
    try {
      if (!(await savedForFileAction())) return;
      const result = await apiPost<{ file: string; words: number }>(`/api/documents/${initial.id}/file`);
      toast({ title: tr("文档已保存到本地文件"), description: result.file, duration: 8000 });
    } catch (cause) {
      toast({ title: tr("保存文件失败"), description: errorMessage(cause), tone: "error" });
    } finally {
      setFileBusy(null);
    }
  };

  const exportFile = async (format: "md" | "txt" | "docx") => {
    if (fileBusy) return;
    setFileBusy(format);
    try {
      if (!(await savedForFileAction())) return;
      const response = await fetch(apiUrl(`/api/documents/${initial.id}/export?format=${format}`), {
        cache: "no-store",
      });
      if (!response.ok) {
        const text = (await response.text()).trim();
        let message = text || `HTTP ${response.status}`;
        try {
          const payload = JSON.parse(text) as { error?: unknown };
          if (typeof payload.error === "string") message = payload.error;
        } catch {
          /* a proxy or host error may be plain text */
        }
        throw new Error(message);
      }
      const blob = await response.blob();
      const fallback = `${title.trim() || "未命名文档"}.${format}`;
      const name = downloadName(response.headers.get("Content-Disposition"), fallback);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = name;
      anchor.click();
      URL.revokeObjectURL(url);
      toast({ title: tr("已导出文件") });
    } catch (cause) {
      toast({ title: tr("导出文件失败"), description: errorMessage(cause), tone: "error" });
    } finally {
      setFileBusy(null);
    }
  };

  const printDocument = async () => {
    if (fileBusy) return;
    setFileBusy("print");
    const win = window.open("", "_blank", "width=900,height=1000");
    if (!win) {
      toast({ title: tr("浏览器拦截了新窗口"), tone: "error" });
      setFileBusy(null);
      return;
    }
    try {
      if (!(await savedForFileAction())) {
        win.close();
        return;
      }
      const printTitle = titleRef.current.trim() || tr("未命名文档");
      const body = editor?.getHTML() ?? contentRef.current;
      win.document.write(`<!doctype html><html lang="${document.documentElement.lang || "zh"}"><head><meta charset="utf-8" /><title>${escapePrintHtml(printTitle)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#fff;color:#1d1b17}
  main{max-width:760px;margin:0 auto;padding:48px 52px 72px;font-family:"Songti SC","Noto Serif CJK SC","SimSun",Georgia,serif;font-size:18px;font-weight:400;line-height:1.95;letter-spacing:.02em;text-rendering:optimizeLegibility}
  h1,h2,h3{font-family:"PingFang SC","Microsoft YaHei",sans-serif;font-weight:650;line-height:1.4;letter-spacing:.02em;text-indent:0}
  h1{font-size:1.55em;margin-top:.4em}
  h2{font-size:1.3em;margin-top:1.2em}
  h3{font-size:1.12em;margin-top:1em}
  p{margin:.72em 0 0;text-indent:2em}
  p:has(>br:only-child){text-indent:0}
  ul,ol{padding-left:1.6em}
  li{margin:.2em 0}
  blockquote{margin:1em 0;border-left:3px solid #b6a889;padding-left:1em;color:#4a4740;font-style:normal}
  hr{border:0;border-top:1px solid #d8d2c5;margin:1.6em 0}
  strong{font-weight:650}
  code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em;background:#f3efe5;padding:.1em .35em;border-radius:4px}
  mark{background:#f1e2ac;color:inherit;padding:0 .1em;border-radius:2px}
  a{color:inherit}
  @page{size:A4;margin:22mm 18mm}
  @media print{body{background:#fff}main{max-width:none;padding:0}}
</style></head><body><main>${body}</main><script>window.addEventListener("load", () => setTimeout(() => window.print(), 300));</script></body></html>`);
      win.document.close();
    } catch (cause) {
      win.close();
      toast({ title: tr("打印准备失败"), description: errorMessage(cause), tone: "error" });
    } finally {
      setFileBusy(null);
    }
  };

  const goBack = async () => {
    await flush();
    router.push("/documents");
  };

  const saveLabel =
    saveState === "saving"
      ? tr("正在保存…")
      : saveState === "dirty"
        ? tr("等待保存")
        : saveState === "error"
          ? tr("保存失败")
          : tr("已保存");

  return (
    <AppShell active="documents">
      <EditorBridgeProvider value={bridge}>
        <div className="flex min-h-dvh w-full min-w-0">
          <div className="min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8">
            <div className="mx-auto w-full max-w-4xl">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" icon={<ArrowLeft className="size-3.5" />} onClick={() => void goBack()}>
            {tr("返回文档")}
          </Button>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span
              className={`px-1 text-[11.5px] ${
                saveState === "error" ? "text-danger" : saveState === "saved" ? "text-ink-4" : "text-ink-3"
              }`}
              role="status"
            >
              {saveLabel}
            </span>
            <Button variant={aiOpen ? "primary" : "secondary"} size="sm" icon={<Sparkles className="size-3.5" />} onClick={() => setAiOpen((open) => !open)} aria-pressed={aiOpen}>
              {tr("AI 协作")}
            </Button>
            <Button
              variant={companionSettings.enabled ? "primary" : "secondary"}
              size="sm"
              icon={<Feather className="size-3.5" />}
              onClick={toggleCompanion}
              aria-pressed={companionSettings.enabled}
              title={companionSettings.enabled ? tr("伴写已开：停笔后自动续写，Tab 接受，Esc 忽略") : tr("开启伴写")}
            >
              {tr("伴写")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<FolderDown className="size-3.5" />}
              loading={fileBusy === "store"}
              disabled={fileBusy !== null && fileBusy !== "store"}
              onClick={() => void storeToFile()}
              title={tr("把这篇文档存成电脑里的 Markdown 文件")}
            >
              {tr("存到文件")}
            </Button>
            <Dropdown
              trigger={
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Download className="size-3.5" />}
                  loading={fileBusy === "md" || fileBusy === "txt" || fileBusy === "docx"}
                  disabled={fileBusy !== null && fileBusy !== "md" && fileBusy !== "txt" && fileBusy !== "docx"}
                >
                  {tr("另存为")}
                  <ChevronDown className="size-3" aria-hidden />
                </Button>
              }
              items={[
                {
                  label: tr("Markdown（.md）"),
                  hint: tr("保留标题与格式"),
                  disabled: fileBusy !== null,
                  onSelect: () => void exportFile("md"),
                },
                {
                  label: tr("纯文本（.txt）"),
                  hint: tr("适合粘贴与打印"),
                  disabled: fileBusy !== null,
                  onSelect: () => void exportFile("txt"),
                },
                {
                  label: tr("Word 文档（.docx）"),
                  hint: tr("Word 与 WPS 可继续编辑"),
                  disabled: fileBusy !== null,
                  onSelect: () => void exportFile("docx"),
                },
              ]}
            />
            <Button
              variant="secondary"
              size="sm"
              icon={<Printer className="size-3.5" />}
              loading={fileBusy === "print"}
              disabled={fileBusy !== null && fileBusy !== "print"}
              onClick={() => void printDocument()}
              title={tr("打印这篇文档，也可以另存为 PDF")}
            >
              {tr("打印")}
            </Button>
            <Button variant="ghost" size="sm" icon={<RefreshCw className="size-3.5" />} loading={reloading} onClick={() => void reload()}>
              {tr("重新载入")}
            </Button>
            <Button variant="secondary" size="sm" icon={<Link2 className="size-3.5" />} onClick={() => void openInsert()}>
              {tr("插入到作品")}
            </Button>
          </div>
        </div>

        {saveError ? (
          <div role="alert" className="mt-4 flex items-start gap-2 rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-[12px] leading-relaxed text-danger">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">{saveError}</span>
            <button type="button" className="shrink-0 font-medium underline underline-offset-2" onClick={() => void reload()}>
              {tr("重新载入最新内容")}
            </button>
          </div>
        ) : null}

        <div className="mt-5 flex items-start gap-2">
          <FileText className="mt-2.5 size-5 shrink-0 text-accent/80" aria-hidden />
          <input
            value={title}
            onChange={(event) => changeTitle(event.target.value)}
            onBlur={() => void flush()}
            placeholder={tr("未命名文档")}
            aria-label={tr("文档标题")}
            className="min-w-0 flex-1 bg-transparent font-serif text-[28px] leading-snug text-ink outline-none placeholder:text-ink-4/60 sm:text-[32px]"
          />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 pl-7 text-[11.5px] text-ink-4">
          <span>{tr("{words} 字", { words: wordCount.toLocaleString() })}</span>
          <span>{embedCount > 0 ? tr("已嵌入 {count} 章 · 修改会同步到作品", { count: embedCount }) : tr("独立文档 · 尚未嵌入作品")}</span>
        </div>

        <div className="mt-5 overflow-hidden rounded-lg border border-line bg-surface shadow-xs">
          <div className="border-b border-line bg-paper/70 px-3 py-1.5">
            <DocumentFormattingToolbar editor={editor} />
          </div>
          <div className="px-4 py-5 md:px-8 md:py-7">
            <EditorContent editor={editor} />
          </div>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-ink-4">
          {tr("正文会自动保存。把文档插入章节后，书里的修改和这里的修改会保持同步。")}
        </p>
            </div>
          </div>
          {aiOpen ? (
            <>
              <button
                type="button"
                tabIndex={-1}
                aria-label={tr("收起 AI 协作面板")}
                className="fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px] lg:hidden"
                onClick={() => setAiOpen(false)}
              />
              <aside
                className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[440px] flex-col border-l border-line bg-surface shadow-2xl lg:sticky lg:top-0 lg:z-auto lg:h-dvh lg:w-[390px] lg:max-w-none lg:shrink-0 lg:shadow-none"
                aria-label={tr("文档 AI 协作面板")}
              >
                <DocumentAiPanel
                  documentId={initial.id}
                  title={title.trim() || tr("未命名文档")}
                  selection={selection}
                  bridge={bridge}
                  getDocumentText={getAiDocumentText}
                  companionEnabled={companionSettings.enabled}
                  onToggleCompanion={toggleCompanion}
                  focusSignal={aiFocusSignal}
                  onClose={() => setAiOpen(false)}
                />
              </aside>
            </>
          ) : null}
        </div>
        <SelectionToolbar editor={editor} selection={selection} onAskAi={askAi} />
      </EditorBridgeProvider>
      <InsertDocumentDialog
        open={insertOpen}
        onClose={() => setInsertOpen(false)}
        documentId={initial.id}
        documentTitle={title.trim() || "未命名文档"}
        onInserted={(document) => {
          setEmbedCount(document.embedCount);
          setSaveState("saved");
        }}
      />
    </AppShell>
  );
}

export default function DocumentPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = typeof params.id === "string" ? params.id : "";
  const { data, error, refresh } = useApi<DocumentFile>(id ? `/api/documents/${id}` : null);
  const tr = useT();

  if (error) {
    return (
      <AppShell active="documents">
        <div className="mx-auto flex max-w-xl flex-col items-center gap-3 px-4 py-24 text-center">
          <TriangleAlert className="size-7 text-danger" aria-hidden />
          <h1 className="font-serif text-[22px] text-ink">{tr("文档没能打开")}</h1>
          <p className="text-[12.5px] text-ink-3">{error}</p>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => void refresh()}>{tr("重试")}</Button>
            <Button variant="primary" onClick={() => router.push("/documents")}>{tr("返回文档")}</Button>
          </div>
        </div>
      </AppShell>
    );
  }
  if (!data) {
    return (
      <AppShell active="documents">
        <div className="px-4 py-20 text-center text-[12.5px] text-ink-3">{tr("正在打开文档…")}</div>
      </AppShell>
    );
  }
  return <DocumentEditor key={data.id} initial={data} />;
}
