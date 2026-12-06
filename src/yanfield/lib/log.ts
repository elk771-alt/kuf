import fs from "node:fs";
import path from "node:path";
import { resolveDbPath } from "./db/data-path.mjs";

/**
 * 起笔运行日志：所有 AI 调用与接口错误都落到这里。
 * 内存里留最近 500 条给设置页看，文件追加写，超过 2MB 轮转一份 .1。
 * 日志可能含作品标题等作者内容，只落在本机，不发送。
 */

export type LogLevel = "info" | "warn" | "error";

export interface LogEntry {
  at: string;
  level: LogLevel;
  scope: string;
  message: string;
  data?: unknown;
}

const MAX_BUFFER = 500;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const buffer: LogEntry[] = [];
let cachedFile: string | null = null;

function logFile(): string {
  if (cachedFile) return cachedFile;
  const dir = path.join(path.dirname(resolveDbPath()), "logs");
  fs.mkdirSync(dir, { recursive: true });
  cachedFile = path.join(dir, "clio.log");
  return cachedFile;
}

function rotate(file: string): void {
  try {
    const stat = fs.statSync(file);
    if (stat.size < MAX_FILE_BYTES) return;
    fs.renameSync(file, `${file}.1`);
  } catch {
    /* 文件还不存在或改名失败：直接继续写 */
  }
}

export function clioLog(level: LogLevel, scope: string, message: string, data?: unknown): void {
  const entry: LogEntry = { at: new Date().toISOString(), level, scope, message };
  if (data !== undefined) entry.data = data;
  buffer.push(entry);
  if (buffer.length > MAX_BUFFER) buffer.shift();
  try {
    const file = logFile();
    rotate(file);
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
  } catch {
    /* 写盘失败不影响主流程 */
  }
  if (process.env.CLIO_LOG_CONSOLE === "1") {
    console[level === "error" ? "error" : "log"](`[clio:${scope}] ${message}`, data ?? "");
  }
}

export function readLogs(limit = 200, level?: LogLevel): LogEntry[] {
  const entries = level ? buffer.filter((entry) => entry.level === level) : buffer;
  return entries.slice(-Math.max(1, Math.min(limit, MAX_BUFFER)));
}

export function clioLogFile(): string {
  return logFile();
}
