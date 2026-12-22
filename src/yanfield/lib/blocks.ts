/**
 * 顶层段落块：正文与脑图之间的唯一同步单位。
 *
 * 正文（HTML）在编辑器和数据库里都是 ProseMirror 的顶层块序列。这个模块只做四件事：
 * 1. 把正文按顶层块切开（不解析树，只认块级标签的深度）；
 * 2. 给没有 `data-block-id` 的段落补一个稳定 ID；
 * 3. 按给定顺序把块拼回去；
 * 4. 生成用于冲突检测的文本摘要与哈希。
 *
 * 纯函数、零依赖：宿主（node）和浏览器共用同一份实现，避免两边切块结果不一致。
 */

/** 可能出现在正文顶层的块级标签。 */
const BLOCK_TAGS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "section",
  "blockquote", "ul", "ol", "pre", "hr", "figure", "table", "div",
]);

const VOID_TAGS = new Set(["hr", "br", "img", "input"]);

export const BLOCK_ID_ATTR = "data-block-id";

export interface HtmlBlock {
  id: string;
  type: string;
  html: string;
  text: string;
  hash: string;
}

export interface SplitBlock {
  id: string | null;
  type: string;
  html: string;
  text: string;
  hash: string;
}

const TOKEN = /<!--[\s\S]*?-->|<\/?([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|[^<]+/g;
const ID_ATTR = /\sdata-block-id\s*=\s*("([^"]*)"|'([^']*)')/i;

function attrValue(raw: string): string {
  const match = ID_ATTR.exec(raw);
  return match ? (match[2] ?? match[3] ?? "") : "";
}

/** 把 HTML 片段压成纯文本（用于摘要、哈希与脑图标题）。 */
export function blockText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\s*\n\s*/g, " ")
    .trim();
}

/** FNV-1a 32 位哈希，够快且不需要 crypto（浏览器/宿主都能跑）。 */
export function textHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function makeBlock(type: string, html: string, id: string | null): SplitBlock {
  const text = blockText(html);
  return { id: id && id.trim() ? id : null, type, html, text, hash: textHash(text) };
}

/** 按顶层块切分正文。空白与顶层噪声文本并入相邻块，不丢弃内容。 */
export function splitHtmlBlocks(html: string): SplitBlock[] {
  const blocks: SplitBlock[] = [];
  let depth = 0;
  let type = "";
  let start = 0;
  let buffer = "";
  TOKEN.lastIndex = 0;

  for (let match = TOKEN.exec(html); match; match = TOKEN.exec(html)) {
    const [token, tagRaw] = match;
    const tag = (tagRaw ?? "").toLowerCase();
    const isClose = token.startsWith("</");
    const isBlock = BLOCK_TAGS.has(tag);

    if (depth === 0) {
      if (tagRaw === undefined) {
        // 块之间的换行/空白只是分隔符；非空行内文本才按段落收。
        if (!token.trim()) continue;
      }
      if (isBlock && isClose) continue;
      if (isBlock) {
        start = match.index;
        buffer = token;
        type = tag;
        if (VOID_TAGS.has(tag)) {
          blocks.push(makeBlock(type, html.slice(start, match.index + token.length).trim(), attrValue(token)));
          start = match.index + token.length;
          type = "";
          continue;
        }
        depth = 1;
      } else if (!isClose) {
        // 顶层行内内容（少见）：按段落收集，避免内容丢失。
        start = match.index;
        type = "p";
        depth = 1;
      }
      continue;
    }

    buffer += token;
    if (!isBlock) continue;
    if (VOID_TAGS.has(tag)) continue;
    if (isClose) {
      depth -= 1;
      if (depth === 0) {
        blocks.push(makeBlock(type, html.slice(start, match.index + token.length).trim(), attrValue(html.slice(start).split(">", 1)[0])));
        start = match.index + token.length;
        type = "";
      }
    } else {
      depth += 1;
    }
  }

  // 未闭合的尾部内容也保留，绝不丢正文。
  const tail = html.slice(start).trim();
  if (tail) blocks.push(makeBlock(type || "p", tail, attrValue(tail)));
  return blocks;
}

function withBlockId(html: string, id: string): string {
  const opening = /^<([a-zA-Z][\w:-]*)([^>]*)>/.exec(html);
  if (!opening) return html;
  const [, tag, rest] = opening;
  const without = rest.replace(/\sdata-block-id\s*=\s*("[^"]*"|'[^']*')/i, "");
  return `<${tag}${without} ${BLOCK_ID_ATTR}="${id}">${html.slice(opening[0].length)}`;
}

/**
 * 缺失 ID 时的派生 ID：由文本哈希 + 序号决定，同一份正文每次算出来都一样。
 * 这样投影、GET 列表和换序请求三处对得上；真正写回正文时再用它落成显式属性。
 */
export function derivedBlockId(text: string, ordinal: number): string {
  return `b${textHash(text).slice(0, 8)}${ordinal.toString(36)}`;
}

/** 给所有缺少 ID 的顶层块补 ID，返回可写回正文的 HTML（仅在换序时落库）。 */
export function ensureBlockIds(html: string): { html: string; changed: boolean } {
  const blocks = splitHtmlBlocks(html);
  if (blocks.every((block) => block.id)) return { html, changed: false };
  const pieces = blocks.map((block, index) => block.id ? block.html : withBlockId(block.html, derivedBlockId(block.text, index)));
  return { html: pieces.join("\n"), changed: true };
}

/** 带 ID 的块视图：已有 ID 原样保留，缺失的按文本派生；html 为补齐 ID 后的正文。 */
export function blocksWithIds(html: string): { html: string; blocks: HtmlBlock[] } {
  const source = splitHtmlBlocks(html);
  const blocks = source.map((block, index) => {
    const id = block.id ?? derivedBlockId(block.text, index);
    const withId = block.id ? block.html : withBlockId(block.html, id);
    return { id, type: block.type, html: withId, text: block.text, hash: block.hash };
  });
  return { html: blocks.map((block) => block.html).join("\n"), blocks };
}

export function blockIdOf(html: string): string | null {
  return splitHtmlBlocks(html)[0]?.id ?? null;
}

export function newBlockId(): string {
  const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
    : Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  return `b${random}`;
}

/**
 * 按 `order` 重排顶层块并拼回正文。
 * 顺序不是当前块集合的排列时返回 null（调用方回 409/400，绝不静默丢内容）。
 */
export function reorderBlockHtml(html: string, order: readonly string[]): string | null {
  const { blocks } = blocksWithIds(html);
  if (order.length !== blocks.length) return null;
  const byId = new Map(blocks.map((block) => [block.id, block]));
  if (byId.size !== blocks.length) return null;
  const seen = new Set<string>();
  const pieces: string[] = [];
  for (const id of order) {
    const block = byId.get(id);
    if (!block || seen.has(id)) return null;
    seen.add(id);
    pieces.push(block.html);
  }
  if (pieces.length !== blocks.length) return null;
  return pieces.join("\n");
}

/** 章节投影：块 ID、序号、类型、摘要与哈希。 */
export interface BlockRow {
  id: string;
  ordinal: number;
  type: string;
  preview: string;
  hash: string;
}

export function toBlockRows(blocks: readonly HtmlBlock[]): BlockRow[] {
  return blocks.map((block, ordinal) => ({
    id: block.id,
    ordinal,
    type: block.type,
    preview: block.text.slice(0, 80),
    hash: block.hash,
  }));
}
