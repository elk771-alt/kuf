import { ok } from "@/lib/api-utils";
import { clioLog, clioLogFile, readLogs, type LogLevel } from "@/lib/log";

export const runtime = "nodejs";

const LEVELS: LogLevel[] = ["info", "warn", "error"];

/** 读最近的运行日志：设置页诊断用，也可直接 curl。 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const limit = Number(url.searchParams.get("limit") || 200);
  const level = url.searchParams.get("level") as LogLevel | null;
  return ok({
    entries: readLogs(Number.isFinite(limit) ? limit : 200, level && LEVELS.includes(level) ? level : undefined),
    file: clioLogFile(),
  });
}
