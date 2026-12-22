import { spawn } from "node:child_process";
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { exec, get, getDbPath, nowIso, parseJson, run, toJson, tx } from "@/lib/db";
import { getGraph } from "@/lib/db/graph";
import { blocksWithIds, toBlockRows } from "@/lib/blocks";
import type { Chapter, DocumentFile, Novel } from "@/lib/types";
import * as repo from "@/lib/repo";
import { replaceChapterBlocks } from "@/lib/db/chapter-blocks";
import { countWords } from "@/app/api/_lib/text";
import { documentMarkdown } from "@/app/api/_lib/export";

export interface FileSettings {
  root: string;
  /** 保存后自动在作品文件夹里留一份数据库快照 */
  autoBackup: boolean;
  /** 每本书保留多少份快照 */
  keepBackups: number;
}

const KEY = "files";

export function defaultFileRoot(): string {
  return path.join(os.homedir(), "Documents", "起笔");
}

export function getFileSettings(): FileSettings {
  const row = get<{ value: string }>("SELECT value FROM app_settings WHERE key = ?", [KEY]);
  const stored = row ? parseJson<Partial<FileSettings>>(row.value, {}) : {};
  const root = typeof stored.root === "string" && stored.root.startsWith("/") ? stored.root : defaultFileRoot();
  const autoBackup = typeof stored.autoBackup === "boolean" ? stored.autoBackup : true;
  const keepBackups = Number.isFinite(Number(stored.keepBackups)) ? Math.min(100, Math.max(3, Math.round(Number(stored.keepBackups)))) : 12;
  return { root, autoBackup, keepBackups };
}

export function saveFileSettings(patch: Partial<FileSettings>): FileSettings {
  const next = { ...getFileSettings(), ...patch };
  run(
    "INSERT INTO app_settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
    [KEY, toJson(next), nowIso()],
  );
  return next;
}

/** 书名里的路径分隔符与系统保留字符换成短横线，避免建目录失败。 */
export function safeName(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|\n\r\t]/g, "-").replace(/\s+/g, " ").trim();
  return (cleaned || "未命名作品").slice(0, 80);
}

export function bookDirFor(title: string, root = getFileSettings().root): string {
  return path.join(root, safeName(title));
}

export async function ensureBookDir(novel: Novel, root = getFileSettings().root): Promise<{ dir: string; created: boolean }> {
  const dir = bookDirFor(novel.title, root);
  const existed = await stat(dir).then(() => true).catch(() => false);
  await mkdir(path.join(dir, "正文"), { recursive: true });
  await mkdir(path.join(dir, "素材"), { recursive: true });
  await mkdir(path.join(dir, "导出"), { recursive: true });
  await mkdir(path.join(dir, "备份"), { recursive: true });
  if (!existed) {
    await writeFile(
      path.join(dir, "说明.txt"),
      [
        `《${novel.title}》— 起笔 Clio 作品文件夹`,
        "",
        "正文/   每章一个 Markdown 文件（随「导出到文件夹」更新）",
        "素材/   画布上的素材与笔记汇总",
        "导出/   整本导出（Markdown）",
        "备份/   预留：手动或自动备份放这里",
        "",
        "起笔的数据库仍是正文的唯一真相源；这个文件夹是可读、可备份、可版本管理的副本。",
        "在起笔里点「导出到文件夹」即可刷新。",
      ].join("\n"),
      "utf8",
    );
  }
  return { dir, created: !existed };
}

function htmlToMarkdown(html: string): string {
  return html
    .replace(/\r/g, "")
    .replace(/<h([1-4])[^>]*>/gi, (_m, level: string) => `\n${"#".repeat(Number(level))} `)
    .replace(/<\/h[1-4]>/gi, "\n")
    .replace(/<blockquote[^>]*>/gi, "\n> ")
    .replace(/<\/blockquote>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface FolderExportResult {
  dir: string;
  files: string[];
  words: number;
}

/** 把一本书的正文、素材与整本导出写进作品文件夹；数据库不动。 */
export async function exportBookToFolder(novel: Novel, chapters: Chapter[]): Promise<FolderExportResult> {
  const { dir } = await ensureBookDir(novel);
  const files: string[] = [];
  // 调用方按「目录顺序」传入（未分卷在前、再按卷/章），这里不再按 orderIndex 重排，
  // 否则跨卷的章会被打乱。
  const ordered = chapters;
  let words = 0;
  const bookParts: string[] = [`# ${novel.title}`, novel.subtitle ? `\n> ${novel.subtitle}` : "", novel.author ? `\n作者：${novel.author}` : "", ""];

  for (let index = 0; index < ordered.length; index += 1) {
    const chapter = ordered[index];
    words += chapter.wordCount;
    const md = htmlToMarkdown(chapter.content);
    const heading = `# ${chapter.title}`;
    const name = `${String(index + 1).padStart(3, "0")}-${safeName(chapter.title)}.md`;
    const front = [`---`, `title: ${JSON.stringify(chapter.title)}`, `words: ${chapter.wordCount}`, `updated: ${chapter.updatedAt}`, `---`, "", heading, "", md || "_（本章还没有正文）_", ""].join("\n");
    await writeFile(path.join(dir, "正文", name), front, "utf8");
    files.push(`正文/${name}`);
    bookParts.push(heading, "", md || "_（本章还没有正文）_", "");
  }

  const graph = getGraph(novel.id);
  const materials = graph.nodes.filter((node) => node.kind === "fragment" || node.kind === "note");
  const materialMd = [
    `# 《${novel.title}》素材`,
    "",
    `共 ${materials.length} 条。`,
    "",
    ...materials.map((node, index) => {
      const tags = node.tags?.length ? `（标签：${node.tags.join("、")}）` : "";
      return `## ${index + 1}. ${node.title || "无标题"}${tags}\n\n${node.body || ""}\n`;
    }),
  ].join("\n");
  await writeFile(path.join(dir, "素材", "素材.md"), materialMd, "utf8");
  files.push("素材/素材.md");

  const bookName = "整本.md";
  await writeFile(path.join(dir, "导出", bookName), bookParts.join("\n"), "utf8");
  files.push(`导出/${bookName}`);

  return { dir, files, words };
}

/** 「我的文档」的本地副本目录：共用设置里的根目录，放在「文档」子目录下。 */
export function documentDirFor(root = getFileSettings().root): string {
  return path.join(root, "文档");
}

export interface DocumentFileWriteResult {
  dir: string;
  file: string;
  words: number;
}

/**
 * 把一篇独立文档写成可读的 Markdown 副本。
 * 文件名带文档 ID 尾段，避免两篇同名文档互相覆盖；标题改名后会另写一个新文件。
 * 数据库仍是唯一真相源，这个文件只做存储/备份，不会反向读取。
 */
export async function storeDocumentFile(document: DocumentFile): Promise<DocumentFileWriteResult> {
  const dir = documentDirFor();
  await mkdir(dir, { recursive: true });
  const title = document.title.replace(/\s+/g, " ").trim() || "未命名文档";
  const idSuffix = document.id.replace(/^doc_/, "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "document";
  const file = path.join(dir, `${safeName(title)}-${idSuffix}.md`);
  const frontmatter = [
    "---",
    `id: ${JSON.stringify(document.id)}`,
    `title: ${JSON.stringify(title)}`,
    `words: ${document.wordCount}`,
    `updated: ${JSON.stringify(document.updatedAt)}`,
    "---",
    "",
  ].join("\n");
  await writeFile(file, `${frontmatter}${documentMarkdown({ title, content: document.content })}`, "utf8");
  return { dir, file, words: document.wordCount };
}


export interface SnapshotInfo {
  name: string;
  at: string;
  size: number;
}

function backupDirFor(title: string): string {
  return path.join(bookDirFor(title), "备份");
}

/** 用 VACUUM INTO 生成一致的数据库快照（含 WAL 中尚未落盘的内容），再按份数修剪。 */
export async function snapshotBook(novel: Novel): Promise<{ file: string; pruned: number }> {
  const { keepBackups } = getFileSettings();
  const { dir } = await ensureBookDir(novel);
  const backupDir = path.join(dir, "备份");
  await mkdir(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(backupDir, `${safeName(novel.title)}-${stamp}.db`);
  const quoted = file.replace(/'/g, "''");
  exec(`VACUUM INTO '${quoted}'`);
  const items = await listSnapshots(novel);
  const excess = items.slice(keepBackups);
  for (const item of excess) {
    await unlink(path.join(backupDir, item.name)).catch(() => undefined);
  }
  return { file, pruned: excess.length };
}

export async function listSnapshots(novel: Novel): Promise<SnapshotInfo[]> {
  const backupDir = backupDirFor(novel.title);
  const names = await readdir(backupDir).catch(() => [] as string[]);
  const items: SnapshotInfo[] = [];
  for (const name of names) {
    if (!name.endsWith(".db")) continue;
    const info = await stat(path.join(backupDir, name)).catch(() => null);
    if (!info) continue;
    items.push({ name, at: info.mtime.toISOString(), size: info.size });
  }
  return items.sort((a, b) => b.at.localeCompare(a.at));
}

const lastSnapshotAt = new Map<string, number>();
const SNAPSHOT_INTERVAL_MS = 10 * 60 * 1000;

/** 保存节流：同一本书 10 分钟内只快照一次，失败静默（备份不该打断写作）。 */
export async function maybeAutoSnapshot(novel: Novel): Promise<void> {
  const { autoBackup } = getFileSettings();
  if (!autoBackup) return;
  const now = Date.now();
  const last = lastSnapshotAt.get(novel.id) ?? 0;
  if (now - last < SNAPSHOT_INTERVAL_MS) return;
  lastSnapshotAt.set(novel.id, now);
  try {
    await snapshotBook(novel);
  } catch {
    /* 忽略：下一次保存会再试 */
  }
}
/** 仅供宿主调用：在 Finder 中定位文件或文件夹。 */
export function revealInFinder(target: string): void {
  if (process.platform === "darwin") {
    spawn("open", ["-R", target], { detached: true, stdio: "ignore" }).unref();
  }
}

export async function listFolder(pathname: string): Promise<number> {
  return readdir(pathname).then((items) => items.length).catch(() => 0);
}

/* ---------------- 整书版本（JSON 快照 + 可恢复） ---------------- */

export interface BookVersion {
  id: string;
  label: string;
  at: string;
  chapters: number;
  words: number;
}

interface VersionPayload {
  label: string;
  at: string;
  chapters: Array<{ id: string; title: string; volumeId: string | null; orderIndex: number; content: string; wordCount: number }>;
}

function versionDirFor(title: string): string {
  return path.join(bookDirFor(title), "备份", "版本");
}

export async function saveBookVersion(novel: Novel, chapters: Chapter[], label: string): Promise<BookVersion> {
  const dir = versionDirFor(novel.title);
  await mkdir(dir, { recursive: true });
  const at = new Date().toISOString();
  const id = `${at.replace(/[:.]/g, "-")}.json`;
  const payload: VersionPayload = {
    label: label.trim().slice(0, 40) || "未命名版本",
    at,
    chapters: chapters.map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      volumeId: chapter.volumeId,
      orderIndex: chapter.orderIndex,
      content: chapter.content,
      wordCount: chapter.wordCount,
    })),
  };
  await writeFile(path.join(dir, id), JSON.stringify(payload, null, 2), "utf8");
  return { id, label: payload.label, at, chapters: payload.chapters.length, words: payload.chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0) };
}

export async function listBookVersions(novel: Novel): Promise<BookVersion[]> {
  const dir = versionDirFor(novel.title);
  const names = await readdir(dir).catch(() => [] as string[]);
  const items: BookVersion[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const raw = await readFile(path.join(dir, name), "utf8").catch(() => "");
    if (!raw) continue;
    try {
      const payload = JSON.parse(raw) as VersionPayload;
      items.push({
        id: name,
        label: payload.label || "未命名版本",
        at: payload.at || name,
        chapters: payload.chapters?.length ?? 0,
        words: (payload.chapters ?? []).reduce((sum, chapter) => sum + (chapter.wordCount ?? 0), 0),
      });
    } catch {
      /* 跳过损坏文件 */
    }
  }
  return items.sort((a, b) => b.at.localeCompare(a.at));
}

/** 恢复到某个版本：先给当前状态留一份快照，再把章节正文写回，最后重建段落投影。 */
export async function restoreBookVersion(novel: Novel, versionId: string): Promise<{ restored: number; snapshot: string }> {
  const file = path.join(versionDirFor(novel.title), path.basename(versionId));
  const raw = await readFile(file, "utf8").catch(() => "");
  if (!raw) throw new Error("找不到这个版本");
  const payload = JSON.parse(raw) as VersionPayload;
  const snapshot = await snapshotBook(novel);
  let restored = 0;
  tx(() => {
    for (const chapter of payload.chapters ?? []) {
      const current = repo.getChapter(chapter.id);
      if (!current || current.novelId !== novel.id) continue;
      const blocks = blocksWithIds(chapter.content);
      repo.updateChapter(chapter.id, { title: chapter.title, content: blocks.html, wordCount: countWords(chapter.content) });
      replaceChapterBlocks(chapter.id, toBlockRows(blocks.blocks), nowIso());
      restored += 1;
    }
  });
  return { restored, snapshot: path.basename(snapshot.file) };
}
