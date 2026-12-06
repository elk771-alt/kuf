import { readBody } from "@/app/api/_lib/http";
import { bad, ok } from "@/lib/api-utils";
import { clioLog, type LogLevel } from "@/lib/log";

export const runtime = "nodejs";

/** 浏览器端把未捕获错误报上来，落进同一份 clio.log。 */
export async function POST(request: Request) {
  const body = await readBody(request);
  const message = typeof body.message === "string" ? body.message.slice(0, 2000) : "";
  if (!message.trim()) return bad("日志内容不能为空");
  const level: LogLevel = body.level === "warn" || body.level === "error" ? body.level : "info";
  clioLog(level, typeof body.scope === "string" && body.scope ? body.scope.slice(0, 60) : "client", message, body.data);
  return ok({ logged: true });
}

export const maxDuration = 10;
