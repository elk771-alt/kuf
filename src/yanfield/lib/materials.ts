import { execFile } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface FetchedMaterial {
  title: string;
  text: string;
  source: string;
  words: number;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&amp;/g, "&");
}

/** 把 HTML 正文压成纯文本：去掉脚本样式，块级元素换行。 */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .replace(/^\s+|\s+$/g, "");
}

export function htmlTitle(html: string, fallback: string): string {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  if (og) return decodeEntities(og[1]).trim();
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (title) return decodeEntities(title[1]).replace(/\s+/g, " ").trim().slice(0, 120);
  return fallback;
}

/** 抓网页正文；只接受 http(s)，体积与字数都有上限。 */
export async function fetchWebMaterial(rawUrl: string): Promise<FetchedMaterial> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error("链接格式不对，请贴上完整的 http(s) 地址。");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("只支持 http(s) 链接。");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { "user-agent": "Mozilla/5.0 (compatible; Clio/0.1; +local)" },
    });
    if (!response.ok) throw new Error(`抓取失败：HTTP ${response.status}`);
    const type = response.headers.get("content-type") ?? "";
    if (!/text\/html|text\/plain|application\/xhtml/i.test(type)) throw new Error(`这个地址不是网页文本（${type || "未知类型"}）。`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > 2_000_000) throw new Error("页面太大，请换一个页面或手动摘录。");
    const html = buffer.toString("utf8");
    const text = htmlToText(html).slice(0, 20000);
    if (text.length < 60) throw new Error("这个页面没有抓到可用正文，可能需要登录或由脚本渲染。");
    return { title: htmlTitle(html, url.hostname), text, source: `web:${url.href}`, words: text.replace(/\s+/g, "").length };
  } finally {
    clearTimeout(timer);
  }
}

/** 读取 .epub：解包后把 xhtml/html 拼成正文；用系统 unzip，避免引入依赖。 */
export async function parseEpub(fileName: string, data: Buffer): Promise<FetchedMaterial> {
  const dir = await mkdtemp(path.join(tmpdir(), "clio-epub-"));
  const file = path.join(dir, "book.epub");
  try {
    await writeFile(file, data);
    const { stdout: list } = await run("unzip", ["-Z1", file], { maxBuffer: 8 << 20 });
    const entries = list.split("\n").map((line) => line.trim()).filter((line) => /\.(x?html?|htm)$/i.test(line)).slice(0, 120);
    if (entries.length === 0) throw new Error("这个 EPUB 里没有找到正文文件。");
    const parts: string[] = [];
    for (const entry of entries) {
      try {
        const { stdout } = await run("unzip", ["-p", file, entry], { maxBuffer: 16 << 20 });
        const text = htmlToText(stdout);
        if (text.length > 40) parts.push(text);
      } catch {
        /* 单个文件坏掉不影响其它 */
      }
      if (parts.join("\n\n").length > 60000) break;
    }
    const text = parts.join("\n\n").slice(0, 20000).trim();
    if (!text) throw new Error("这个 EPUB 没有抽取到正文。");
    const { stdout: head } = await run("unzip", ["-p", file, "OEBPS/content.opf"], { maxBuffer: 4 << 20 }).catch(() => ({ stdout: "" }));
    const titleMatch = head.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i);
    const title = titleMatch ? decodeEntities(titleMatch[1]).trim().slice(0, 120) : fileName.replace(/\.epub$/i, "");
    return { title, text, source: `epub:${fileName}`, words: text.replace(/\s+/g, "").length };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** 纯文本 / Markdown 直接读。 */
export function parsePlainText(fileName: string, data: Buffer): FetchedMaterial {
  const text = data.toString("utf8").replace(/\r\n?/g, "\n").slice(0, 20000).trim();
  if (!text) throw new Error("文件是空的。");
  return { title: fileName.replace(/\.(txt|md|markdown)$/i, ""), text, source: `file:${fileName}`, words: text.replace(/\s+/g, "").length };
}
