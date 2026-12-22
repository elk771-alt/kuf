/**
 * 导出工具：把作品/卷/章渲染为 Markdown 或纯文本，并生成附件下载响应。
 */
import type { Chapter, DocumentFile, Novel, Volume } from "@/lib/types";
import { blocksWithIds } from "@/lib/blocks";
import { getTemplate} from "@/lib/templates";
import { resolveTemplate } from "@/lib/template-registry";
import { stripHtml } from "@/lib/ui/cn";
import TurndownService from "turndown";
import { looksLikeHtml, textToHtml } from "./text";

export type ExportFormat = "md" | "txt" | "fountain";
export type ExportScope = "book" | "volume" | "chapter";

export interface ExportVolumeGroup {
  volume: Volume;
  chapters: Chapter[];
}

export interface ExportInput {
  novel: Novel;
  format: ExportFormat;
  scope: ExportScope;
  volumes: ExportVolumeGroup[];
  looseChapters: Chapter[];
}

export interface ExportResult {
  body: string;
  fileName: string;
  contentType: string;
}

const SCOPE_LABEL: Record<ExportScope, string> = { book: "全书", volume: "分卷", chapter: "单章" };

const markdownConverter = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
  emDelimiter: "*",
  hr: "---",
});
markdownConverter.addRule("strike", {
  filter: (node) => ["DEL", "S", "STRIKE"].includes(node.nodeName),
  replacement: (content) => `~~${content}~~`,
});
markdownConverter.addRule("underline", {
  filter: "u",
  replacement: (content) => `<u>${content}</u>`,
});
markdownConverter.addRule("highlight", {
  filter: "mark",
  replacement: (content) => `<mark>${content}</mark>`,
});

export function asExportFormat(value: string | null | undefined): ExportFormat {
  if (value === "txt") return "txt";
  if (value === "fountain") return "fountain";
  return "md";
}

export function asExportScope(value: string | null | undefined): ExportScope {
  if (value === "volume" || value === "chapter") return value;
  return "book";
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function dateStamp(date = new Date()): string {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;
}

/** 文件名去非法字符（保留中文）并限制长度 */
export function safeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\r\n\t]/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.slice(0, 80) || "clio";
}

function plain(html: string): string {
  return stripHtml(html)
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function markdown(content: string): string {
  if (!content.trim()) return "";
  const isHtml = looksLikeHtml(content) || /<(?:hr|pre|code|u|s|del|mark)\b[^>]*>/i.test(content);
  return markdownConverter.turndown(isHtml ? content : textToHtml(content)).trim();
}

function heading(text: string, level: number, format: ExportFormat): string {
  return format === "md" ? `${"#".repeat(level)} ${text}` : text;
}

/** Fountain（剧本纯文本格式）：标题页 + 每章一个强制场景标题 + 动作行。 */
/** 剧本类章节：按「场景标题 / 动作 / 对白」小节转成 Fountain。 */
function screenplayChapter(chapter: Chapter, index: number): string[] {
  const blocks = blocksWithIds(chapter.content || "").blocks;
  const out: string[] = [];
  let section = "";
  let sceneHeading: string | null = null;
  for (const block of blocks) {
    const text = block.text.trim();
    if (!text) continue;
    if (/^h[1-6]$/.test(block.type)) {
      section = text;
      continue;
    }
    if (section === "场景标题" && sceneHeading === null) {
      sceneHeading = text;
      continue;
    }
    if (section === "对白") {
      for (const line of text.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const match = trimmed.match(/^([^：:]{1,16})[：:]\s*(.*)$/);
        if (match && match[2].trim()) {
          out.push(match[1].trim(), match[2].trim());
        } else {
          out.push(`（${trimmed}）`);
        }
      }
      continue;
    }
    // 动作与其余小节（钩子、反转等）一律按动作行处理
    out.push(text.replace(/\s*\n\s*/g, " "));
  }
  const title = chapter.title?.trim() || `第 ${index + 1} 场`;
  return [`. ${sceneHeading ?? title}`, "", ...out, ""];
}


export interface ShotRow {
  shot: string;
  duration: string;
  framing: string;
  visual: string;
  voice: string;
  music: string;
}

const SHOT_KEYS: Array<[keyof ShotRow, RegExp]> = [
  ["duration", /(?:时长|duration)\s*[:：]\s*([^\n]+)/i],
  ["framing", /(?:景别|framing|shot size)\s*[:：]\s*([^\n]+)/i],
];

/** 把「镜头」小节的正文拆成镜头表一行；没有小节的章退化为单行。 */
export function parseShotRows(chapter: Chapter): ShotRow[] {
  const sections = chapter.content.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>([\s\S]*?)(?=<h2[^>]*>|$)/g);
  const rows: ShotRow[] = [];
  for (const match of sections) {
    const title = stripText(match[1]);
    const paragraphs = match[2]
      .replace(/<\/p>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .split(/\n+/)
      .map((line) => stripText(line))
      .filter(Boolean);
    if (!title && paragraphs.length === 0) continue;
    const row: ShotRow = { shot: title, duration: "", framing: "", visual: "", voice: "", music: "" };
    const rest: string[] = [];
    for (const line of paragraphs) {
      const duration = line.match(/^(?:时长|duration)\s*[:：]\s*(.+)$/i);
      if (duration) { row.duration = duration[1].trim(); continue; }
      const framing = line.match(/^(?:景别|framing|shot size)\s*[:：]\s*(.+)$/i);
      if (framing) { row.framing = framing[1].trim(); continue; }
      const voice = line.match(/^(?:旁白|字幕|voice\s*over|vo)\s*[:：]\s*(.+)$/i);
      if (voice) { row.voice = voice[1].trim(); continue; }
      const music = line.match(/^(?:音乐|音效|music|sfx)\s*[:：]\s*(.+)$/i);
      if (music) { row.music = music[1].trim(); continue; }
      rest.push(line);
    }
    row.visual = rest.join(" ");
    rows.push(row);
  }
  if (rows.length === 0) {
    const text = stripText(chapter.content);
    if (text) rows.push({ shot: chapter.title, duration: "", framing: "", visual: text, voice: "", music: "" });
  }
  return rows;
}

function stripText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** 镜头表（Markdown / txt）；列缺内容时留空。 */
export function shotTableMarkdown(chapter: Chapter): string[] {
  const rows = parseShotRows(chapter);
  const header = ["镜头", "时长", "景别", "画面", "旁白/字幕", "音乐/音效"];
  const cell = (value: string) => value.replace(/\|/g, "\\|").replace(/\n+/g, " ");
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${[row.shot, row.duration, row.framing, row.visual, row.voice, row.music].map(cell).join(" | ")} |`),
  ];
  return lines;
}

function buildFountainResult(input: ExportInput): ExportResult {
  const { novel, volumes, looseChapters } = input;
  const chapters = [...volumes.flatMap((group) => group.chapters), ...looseChapters];
  const screenplay = resolveTemplate(novel.templateId).exportKind === "screenplay";
  const lines: string[] = [
    `Title: ${novel.title}`,
    "Credit: 起笔 Clio",
    `Author: ${novel.author || "未署名"}`,
    `Draft date: ${dateStamp()}`,
    "",
  ];
  chapters.forEach((chapter, index) => {
    if (screenplay) {
      lines.push(...screenplayChapter(chapter, index));
      return;
    }
    lines.push(`. ${chapter.title?.trim() || `第 ${index + 1} 章`}`, "");
    const paragraphs = plain(chapter.content)
      .split(/\n{2,}/)
      .map((paragraph) => paragraph.replace(/\s*\n\s*/g, " ").trim())
      .filter(Boolean);
    if (paragraphs.length === 0) {
      lines.push("<!-- 空场景 -->", "");
      return;
    }
    for (const paragraph of paragraphs) lines.push(paragraph, "");
  });
  return {
    body: `${lines.join("\n").trim()}\n`,
    fileName: `${safeFileName(novel.title)}-全书-${dateStamp()}.fountain`,
    contentType: "text/plain; charset=utf-8",
  };
}

export function buildExport(input: ExportInput): ExportResult {
  const { novel, format, scope, volumes, looseChapters } = input;
  if (format === "fountain") return buildFountainResult(input);
  const lines: string[] = [];

  const shots = resolveTemplate(novel.templateId).exportKind === "shots";
  const chapterBlock = (chapter: Chapter, level: number): void => {
    lines.push(heading(chapter.title, level, format));
    if (shots) {
      lines.push(...(format === "md" ? shotTableMarkdown(chapter) : shotTableMarkdown(chapter).map((line) => line.replace(/\|/g, " ").replace(/^-+$/, ""))));
      lines.push("");
      return;
    }
    const text = format === "md" ? markdown(chapter.content) : plain(chapter.content);
    if (text) lines.push("", text);
    lines.push("");
  };

  const volumeBlock = (group: ExportVolumeGroup, level: number): void => {
    lines.push(heading(group.volume.title, level, format));
    const summary = plain(group.volume.summary);
    if (summary) lines.push("", format === "md" ? `> ${summary.replace(/\n+/g, " ")}` : summary);
    lines.push("");
    for (const chapter of group.chapters) chapterBlock(chapter, level + 1);
  };

  const novelMeta = (): void => {
    if (format !== "md") {
      lines.push(novel.title, "");
      const meta: string[] = [];
      if (novel.author) meta.push(`作者：${novel.author}`);
      if (novel.genre) meta.push(`题材：${novel.genre}`);
      if (meta.length > 0) lines.push(meta.join("\n"), "");
      const synopsis = novel.synopsis.trim();
      if (synopsis) lines.push("简介", "", synopsis, "");
      return;
    }
    lines.push(heading(novel.title, 1, format), "");
    const meta: string[] = [];
    if (novel.author) meta.push(`作者：${novel.author}`);
    if (novel.genre) meta.push(`题材：${novel.genre}`);
    if (novel.tags.length > 0) meta.push(`标签：${novel.tags.join(" / ")}`);
    if (meta.length > 0) lines.push(meta.join("  \n"), "");
    const synopsis = novel.synopsis.trim();
    if (synopsis) lines.push(`> ${synopsis.replace(/\n+/g, " ")}`, "");
  };

  if (scope === "book") {
    novelMeta();
    for (const group of volumes) volumeBlock(group, 2);
    if (looseChapters.length > 0) {
      lines.push(heading("未分卷章节", 2, format), "");
      for (const chapter of looseChapters) chapterBlock(chapter, 3);
    }
  } else if (scope === "volume") {
    novelMeta();
    const group = volumes[0];
    if (group) volumeBlock(group, 2);
  } else {
    novelMeta();
    const chapter = volumes.flatMap((group) => group.chapters)[0] ?? looseChapters[0];
    if (chapter) {
      lines.push(heading(chapter.title, 2, format));
      const text = format === "md" ? markdown(chapter.content) : plain(chapter.content);
      if (text) lines.push("", text);
      lines.push("");
    }
  }

  const body = `${lines.join("\n").trim()}\n`;
  return {
    body,
    fileName: `${safeFileName(novel.title)}-${SCOPE_LABEL[scope]}-${dateStamp()}.${format}`,
    contentType: format === "md" ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8",
  };
}

/** 单章正文转 Markdown（Obsidian 导出复用同一套转换规则）。 */
export function chapterToMarkdown(chapter: Chapter): string {
  return markdown(chapter.content);
}

export type DocumentExportFormat = "md" | "txt";

/** 独立文档的 Markdown 正文（文件夹存储与文件下载共用）。 */
export function documentMarkdown(document: Pick<DocumentFile, "title" | "content">): string {
  const title = document.title.replace(/\s+/g, " ").trim() || "未命名文档";
  const body = markdown(document.content).trim();
  return body ? `# ${title}\n\n${body}\n` : `# ${title}\n`;
}

/** 独立文档导出：Markdown 或纯文本，不包含数据库里的内部联动标记。 */
export function buildDocumentExport(document: DocumentFile, format: DocumentExportFormat): ExportResult {
  const title = document.title.replace(/\s+/g, " ").trim() || "未命名文档";
  const body =
    format === "md"
      ? documentMarkdown(document)
      : `${title}\n\n${plain(document.content)}\n`;
  return {
    body,
    fileName: `${safeFileName(title)}-${dateStamp()}.${format}`,
    contentType: format === "md" ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8",
  };
}

/** 构造带 Content-Disposition 的附件下载响应（中文文件名走 RFC 5987） */
export function buildExportResponse(result: ExportResult): Response {
  const format = result.fileName.split(".").pop() || "txt";
  const asciiName = `yanfield-${dateStamp()}.${format}`;
  const headers = new Headers({
    "Content-Type": result.contentType,
    "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(result.fileName)}`,
    "Cache-Control": "no-store",
  });
  return new Response(result.body, { status: 200, headers });
}
