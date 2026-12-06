"use client";

import * as React from "react";
import { Download, FileText, FolderOpen, Printer } from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import { Button, Card, Input, Select, Skeleton, useToast } from "@/components/ui/kit";
import { apiGet, apiPost, apiUrl, useApi } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { Chapter, Novel, Volume } from "@/lib/types";

interface TreeSummary {
  novel: Novel;
  volumes: Volume[];
  looseChapters: Chapter[];
}

interface TreeFull {
  novel: Novel;
  volumes: (Volume & { chapters: Chapter[] })[];
  looseChapters: Chapter[];
}

type Format = "md" | "txt" | "fountain";

const FORMAT_OPTIONS = [
  { value: "md", label: "Markdown（.md）" },
  { value: "txt", label: "纯文本（.txt）" },
  { value: "fountain", label: "Fountain 剧本（.fountain）" },
];

const OBSIDIAN_KEY = "clio:obsidian-vault";

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 输出页：下载电子稿、写入 Obsidian、打印或存 PDF。 */
export default function ExportPage({ novelId }: { novelId: string }) {
  const tr = useT();
  const { toast } = useToast();
  const { data } = useApi<TreeSummary>(`/api/novels/${novelId}/tree?view=summary`);
  const [format, setFormat] = React.useState<Format>("md");
  const [vault, setVault] = React.useState("");
  const [busy, setBusy] = React.useState<"download" | "docx" | "obsidian" | "print" | "folder" | null>(null);

  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem(OBSIDIAN_KEY);
      if (saved) setVault(saved);
    } catch {
      /* ignore */
    }
  }, []);

  const download = async () => {
    setBusy("download");
    try {
      const result = await apiGet<{ filename: string; content: string; mime: string }>(
        `/api/export/${novelId}?format=${format}&scope=book`,
      );
      const blob = new Blob([result.content], { type: result.mime || "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = result.filename;
      anchor.click();
      URL.revokeObjectURL(url);
      toast({ title: tr("已下载") });
    } catch (error) {
      toast({ title: tr("下载失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const downloadDocx = async () => {
    setBusy("docx");
    try {
      const response = await fetch(apiUrl(`/api/export/${novelId}/docx`));
      if (!response.ok) throw new Error(await response.text());
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${data?.novel?.title || "未命名"}.docx`;
      anchor.click();
      URL.revokeObjectURL(url);
      toast({ title: tr("已下载") });
    } catch (error) {
      toast({ title: tr("下载失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const writeObsidian = async () => {
    const target = vault.trim();
    if (!target) {
      toast({ title: tr("先填 Obsidian 库的路径"), tone: "error" });
      return;
    }
    setBusy("obsidian");
    try {
      const result = await apiPost<{ dir: string; files: string[] }>(`/api/export/${novelId}/obsidian`, { vaultPath: target });
      window.localStorage.setItem(OBSIDIAN_KEY, target);
      toast({ title: tr("已写入 Obsidian"), description: tr("{count} 个文件 → {dir}", { count: result.files.length, dir: result.dir }) });
    } catch (error) {
      toast({ title: tr("写入失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const printBook = async () => {
    setBusy("print");
    try {
      const tree = await apiGet<TreeFull>(`/api/novels/${novelId}/tree?view=full`);
      const chapters = [
        ...tree.volumes.flatMap((volume) => volume.chapters.map((chapter) => ({ volume: volume.title, chapter }))),
        ...tree.looseChapters.map((chapter) => ({ volume: "", chapter })),
      ];
      const body = chapters
        .map(({ volume, chapter }) => {
          const heading = volume ? `${volume} · ${chapter.title}` : chapter.title;
          return `<section><h2>${escapeHtml(heading)}</h2>${chapter.content ?? ""}</section>`;
        })
        .join("");
      const win = window.open("", "_blank", "width=900,height=1000");
      if (!win) {
        toast({ title: tr("浏览器拦截了新窗口"), tone: "error" });
        return;
      }
      win.document.write(`<!doctype html><html lang="zh"><head><meta charset="utf-8" /><title>${escapeHtml(tree.novel.title)}</title>
<style>
  body{margin:0;background:#fff;color:#111}
  main{max-width:720px;margin:0 auto;padding:48px 48px 72px;font-family:"Songti SC","Noto Serif CJK SC",Georgia,serif;font-size:16px;line-height:1.9}
  h1{font-size:30px;text-align:center;margin:0 0 8px}
  .meta{text-align:center;color:#666;font-size:12px;margin-bottom:40px}
  h2{font-size:18px;margin:36px 0 14px;page-break-after:avoid}
  section{page-break-inside:auto}
  p{margin:0 0 .8em;text-indent:2em;text-align:justify}
  blockquote{margin:1em 0;padding-left:1em;border-left:3px solid #ddd;color:#444}
  img{max-width:100%}
  hr{border:0;border-top:1px solid #ddd;margin:2em 0}
  @page{margin:22mm 18mm}
  @media print{main{padding:0}}
</style></head><body><main><h1>${escapeHtml(tree.novel.title)}</h1>
<div class="meta">${escapeHtml(tree.novel.author || "")}${tree.novel.status ? ` · ${escapeHtml(tree.novel.status)}` : ""}</div>
${body}</main><script>window.addEventListener("load", () => setTimeout(() => window.print(), 300));</script></body></html>`);
      win.document.close();
    } catch (error) {
      toast({ title: tr("打印准备失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  if (!data) {
    return (
      <AppShell novelId={novelId} active="export">
        <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-6 md:px-8">
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell novelId={novelId} active="export">
      <div className="mx-auto w-full max-w-4xl space-y-5 px-4 py-6 md:px-8">
        <header className="space-y-1">
          <h1 className="text-xl font-semibold text-ink">{tr("输出")}</h1>
          <p className="text-[13px] leading-6 text-ink-3">
            {tr("电子稿先从这里出：Markdown / 纯文本 / Fountain 剧本，或者直接打印成 PDF。格式化电子书（EPUB、docx）在下一期。")}
          </p>
        </header>

        <Card className="space-y-4 p-5">
          <div className="flex items-center gap-2">
            <FileText className="size-4 text-ink-3" />
            <h2 className="text-[13.5px] font-medium text-ink">{tr("下载电子稿")}</h2>
          </div>
          <div className="grid gap-3 @min-[600px]:grid-cols-[220px_1fr] @min-[600px]:items-end">
            <Select label={tr("格式")} value={format} onChange={(event) => setFormat(event.target.value as Format)} options={FORMAT_OPTIONS} />
            <div>
              <Button variant="primary" onClick={download} disabled={busy !== null}>
                <Download className="size-4" />
                {busy === "download" ? tr("生成中…") : tr("下载全书")}
              </Button>
            </div>
          </div>
          <p className="text-[11.5px] text-ink-3">{tr("导出的范围是整本书，按目录顺序。")}</p>
        </Card>

        <Card className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <FileText className="size-4 text-ink-3" />
            <h2 className="text-[13.5px] font-medium text-ink">{tr("Word 文档（.docx）")}</h2>
          </div>
          <p className="text-[12.5px] leading-6 text-ink-2">
            {tr("标题页、章标题与正文按书稿版式排版，Word 与 WPS 都能直接打开。")}
          </p>
          <Button variant="secondary" onClick={downloadDocx} disabled={busy !== null}>
            <Download className="size-4" />
            {busy === "docx" ? tr("生成中…") : tr("下载 Word")}
          </Button>
        </Card>

        <Card className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <FolderOpen className="size-4 text-ink-3" />
            <h2 className="text-[13.5px] font-medium text-ink">{tr("作品文件夹")}</h2>
          </div>
          <p className="text-[12.5px] leading-6 text-ink-2">
            {tr("导出到本机作品文件夹：正文每章一个 Markdown、素材汇总、整本 Markdown，方便备份和版本管理。位置在「设置 → 本地文件」里改。")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={busy !== null}
              onClick={async () => {
                setBusy("folder");
                try {
                  const result = await apiPost<{ dir: string }>(`/api/novels/${novelId}/folder/export`);
                  await apiPost("/api/files/reveal", { path: result.dir }).catch(() => undefined);
                  toast({ title: tr("已导出到作品文件夹"), description: result.dir });
                } catch (cause) {
                  toast({ title: tr("导出失败"), description: cause instanceof Error ? cause.message : undefined, tone: "error" });
                } finally {
                  setBusy(null);
                }
              }}
            >
              {busy === "folder" ? tr("导出中…") : tr("导出到文件夹")}
            </Button>
            <Button
              variant="ghost"
              disabled={busy !== null}
              onClick={async () => {
                const result = await apiPost<{ dir: string }>(`/api/novels/${novelId}/folder`);
                await apiPost("/api/files/reveal", { path: result.dir });
              }}
            >
              {tr("打开文件夹")}
            </Button>
          </div>
        </Card>

        <Card className="space-y-4 p-5">
          <div className="flex items-center gap-2">
            <FolderOpen className="size-4 text-ink-3" />
            <h2 className="text-[13.5px] font-medium text-ink">{tr("写入 Obsidian")}</h2>
          </div>
          <Input
            label={tr("Obsidian 库的绝对路径")}
            placeholder={tr("/Users/你/Documents/我的库")}
            value={vault}
            onChange={(event) => setVault(event.target.value)}
          />
          <Button variant="secondary" onClick={writeObsidian} disabled={busy !== null}>
            {busy === "obsidian" ? tr("写入中…") : tr("写入库")}
          </Button>
          <p className="text-[11.5px] leading-5 text-ink-3">
            {tr("每章一个 Markdown 文件，放在「起笔/<书名>/」，并生成索引.md 的双链目录。")}
          </p>
        </Card>

        <Card className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <Printer className="size-4 text-ink-3" />
            <h2 className="text-[13.5px] font-medium text-ink">{tr("打印 / 存为 PDF")}</h2>
          </div>
          <p className="text-[12.5px] leading-6 text-ink-2">
            {tr("会按书稿版式打开一个打印窗口：A4、正文宋体、段落首行缩进。在系统打印对话框里选「存储为 PDF」即可。")}
          </p>
          <Button variant="primary" onClick={printBook} disabled={busy !== null}>
            <Printer className="size-4" />
            {busy === "print" ? tr("准备中…") : tr("打印整本")}
          </Button>
        </Card>
      </div>
    </AppShell>
  );
}
