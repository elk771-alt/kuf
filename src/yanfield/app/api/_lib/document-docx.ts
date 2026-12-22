/**
 * 独立文档的 DOCX：把编辑器保存的 HTML 转为 WordprocessingML。
 * 字体、字号、粗斜下划线、删除线、颜色、荧光笔、对齐和列表都写成直接的 run 属性，
 * 这样 Word / WPS 不需要样式表也能显示。
 */
import type { DocumentFile } from "@/lib/types";
import { zipStore } from "./docx";

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
export const DOCUMENT_DOCX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

type HtmlElement = {
  kind: "element";
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
};

type HtmlNode = HtmlElement | { kind: "text"; text: string };

type InlineStyle = {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  color?: string;
  shade?: string;
  fontFamily?: string;
  fontSizePt?: number;
};

type TextRun = InlineStyle & { text: string };

type Align = "left" | "center" | "right" | "both";

type DocBlock = {
  kind: "p" | "h1" | "h2" | "h3" | "pre" | "hr";
  runs: TextRun[];
  align?: Align;
  quote?: boolean;
  listDepth?: number;
  prefix?: string;
};

type RunDefaults = {
  font: string;
  size: number;
  bold?: boolean;
};

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const CONTAINER_TAGS = new Set(["div", "section", "article", "main", "figure", "figcaption", "table", "thead", "tbody", "tfoot", "tr", "td", "th"]);
const HEADING_TAGS: Record<string, 1 | 2 | 3> = { h1: 1, h2: 2, h3: 3, h4: 3, h5: 3, h6: 3 };

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  middot: "·",
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const numeric = name[1]?.toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      return Number.isFinite(numeric) ? String.fromCodePoint(numeric) : whole;
    }
    return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
  });
}

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of source.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    const name = match[1]?.toLowerCase();
    if (!name) continue;
    attrs[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attrs;
}

function parseHtml(html: string): HtmlNode[] {
  const root: HtmlElement = { kind: "element", tag: "#root", attrs: {}, children: [] };
  const stack: HtmlElement[] = [root];
  const append = (text: string) => {
    if (text) stack[stack.length - 1]?.children.push({ kind: "text", text: decodeEntities(text) });
  };
  let position = 0;
  while (position < html.length) {
    const lt = html.indexOf("<", position);
    if (lt < 0) {
      append(html.slice(position));
      break;
    }
    append(html.slice(position, lt));
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      position = end < 0 ? html.length : end + 3;
      continue;
    }
    const gt = html.indexOf(">", lt + 1);
    if (gt < 0) {
      append(html.slice(lt));
      break;
    }
    const token = html.slice(lt, gt + 1);
    position = gt + 1;
    if (token.startsWith("<!") || token.startsWith("<?")) continue;
    if (token.startsWith("</")) {
      const tag = token.slice(2, -1).trim().split(/\s+/)[0]?.toLowerCase();
      if (!tag) continue;
      while (stack.length > 1) {
        const closed = stack.pop();
        if (closed?.tag === tag) break;
      }
      continue;
    }
    const inner = token.slice(1, -1).trim();
    const selfClosing = inner.endsWith("/");
    const match = inner.replace(/\/$/, "").trim().match(/^([^\s>]+)([\s\S]*)$/);
    if (!match) continue;
    const tag = match[1]?.toLowerCase() ?? "";
    const element: HtmlElement = {
      kind: "element",
      tag,
      attrs: parseAttrs(match[2] ?? ""),
      children: [],
    };
    stack[stack.length - 1]?.children.push(element);
    if (!selfClosing && !VOID_TAGS.has(tag)) stack.push(element);
  }
  return root.children;
}

function declarations(style: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const part of style.split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const name = part.slice(0, colon).trim().toLowerCase();
    const value = part.slice(colon + 1).trim();
    if (name && value) result[name] = value;
  }
  return result;
}

function parseColor(value: string): string | undefined {
  const text = value.trim().toLowerCase();
  const hex = /^#([\da-f]{3,8})$/i.exec(text)?.[1];
  if (hex) {
    if (hex.length === 3) return [...hex].map((digit) => digit + digit).join("").toUpperCase();
    if (hex.length === 6) return hex.toUpperCase();
    if (hex.length === 8) return hex.slice(0, 6).toUpperCase();
  }
  const rgb = /^rgba?\(([^)]+)\)$/.exec(text)?.[1];
  if (rgb) {
    const parts = rgb.split(/[,\s/]+/).filter(Boolean).slice(0, 3).map((item) => {
      const number = item.endsWith("%") ? (Number.parseFloat(item) / 100) * 255 : Number.parseFloat(item);
      return Math.max(0, Math.min(255, Math.round(number))).toString(16).padStart(2, "0");
    });
    if (parts.length === 3 && parts.every((part) => part !== "NaN" && part.length === 2)) return parts.join("").toUpperCase();
  }
  return undefined;
}

function firstFontName(value: string): string | undefined {
  const raw = value.split(",")[0]?.trim().replace(/^['"]|['"]$/g, "");
  if (!raw || raw.includes("var(") || raw === "inherit") return undefined;
  const aliases: Record<string, string> = {
    simsun: "宋体",
    "songti sc": "宋体",
    songti: "宋体",
    simhei: "黑体",
    "heiti sc": "黑体",
    heiti: "黑体",
    kaiti: "楷体",
    "kaiti sc": "楷体",
    fangsong: "仿宋",
    stfangsong: "仿宋",
    "microsoft yahei": "微软雅黑",
    "pingfang sc": "微软雅黑",
  };
  return aliases[raw.toLowerCase()] ?? raw;
}

function applyDeclarations(style: InlineStyle, values: Record<string, string>): InlineStyle {
  const next = { ...style };
  const family = values["font-family"];
  if (family) next.fontFamily = firstFontName(family);
  const size = values["font-size"];
  if (size) {
    const match = /^([\d.]+)\s*(pt|px)?$/i.exec(size);
    const amount = match ? Number.parseFloat(match[1] ?? "") : NaN;
    if (Number.isFinite(amount) && amount > 0) next.fontSizePt = match?.[2]?.toLowerCase() === "pt" ? amount : amount * 0.75;
  }
  const weight = values["font-weight"];
  if (weight) next.bold = weight === "bold" || weight === "bolder" || Number.parseInt(weight, 10) >= 600;
  const fontStyle = values["font-style"];
  if (fontStyle) next.italic = fontStyle === "italic" || fontStyle === "oblique";
  const decoration = values["text-decoration"] ?? values["text-decoration-line"];
  if (decoration) {
    next.underline = decoration.includes("underline");
    next.strike = decoration.includes("line-through");
  }
  const color = values.color ? parseColor(values.color) : undefined;
  if (color) next.color = color;
  const background = values["background-color"] ?? values["background"];
  const shade = background ? parseColor(background) : undefined;
  if (shade) next.shade = shade;
  return next;
}

function styleFor(node: HtmlElement, inherited: InlineStyle): InlineStyle {
  let next = { ...inherited };
  if (node.tag === "strong" || node.tag === "b") next.bold = true;
  if (node.tag === "em" || node.tag === "i") next.italic = true;
  if (node.tag === "u" || node.tag === "ins") next.underline = true;
  if (node.tag === "s" || node.tag === "strike" || node.tag === "del") next.strike = true;
  if (node.tag === "mark") next.shade = "FFF2A8";
  if (node.tag === "code" || node.tag === "kbd" || node.tag === "samp") {
    next.code = true;
    next.fontFamily ??= "Consolas";
  }
  if (node.tag === "a") {
    next.underline = true;
    next.color ??= "0563C1";
  }
  if (node.attrs.style) next = applyDeclarations(next, declarations(node.attrs.style));
  // 字体/字号样式可能落在 span/div 上；文字对齐是段落级的，不应混入 run。
  const family = node.attrs.face;
  if (family) next.fontFamily = firstFontName(family);
  return next;
}

function collectRuns(children: HtmlNode[], inherited: InlineStyle, out: TextRun[], preformatted: boolean): void {
  for (const child of children) {
    if (child.kind === "text") {
      const text = preformatted ? child.text : child.text.replace(/[\t\r\n ]+/g, " ");
      if (text) out.push({ ...inherited, text });
      continue;
    }
    const style = styleFor(child, inherited);
    if (child.tag === "br") {
      out.push({ ...style, text: "\n" });
      continue;
    }
    if (child.tag === "img") {
      const alt = child.attrs.alt?.trim();
      if (alt) out.push({ ...style, text: `[${alt}]` });
      continue;
    }
    collectRuns(child.children, style, out, preformatted);
  }
}

function trimRuns(runs: TextRun[]): TextRun[] {
  const result = runs.map((run) => ({ ...run }));
  while (result.length > 0) {
    const first = result[0];
    if (!first) break;
    first.text = first.text.replace(/^ +/, "");
    if (first.text) break;
    result.shift();
  }
  while (result.length > 0) {
    const last = result[result.length - 1];
    if (!last) break;
    last.text = last.text.replace(/ +$/, "");
    if (last.text) break;
    result.pop();
  }
  return result;
}

function alignFor(node: HtmlElement): Align | undefined {
  const align = declarations(node.attrs.style ?? "")["text-align"]?.toLowerCase();
  if (align === "center" || align === "right") return align;
  if (align === "justify") return "both";
  if (align === "left" || align === "start") return "left";
  return undefined;
}

function collectBlocks(nodes: HtmlNode[], ctx: { quote: boolean; listDepth: number }, out: DocBlock[]): void {
  let inline: HtmlNode[] = [];
  const flush = (): void => {
    if (inline.length === 0) return;
    const runs: TextRun[] = [];
    collectRuns(inline, {}, runs, false);
    const trimmed = trimRuns(runs);
    if (trimmed.length > 0) out.push({ kind: "p", runs: trimmed, ...(ctx.quote ? { quote: true } : {}) });
    inline = [];
  };
  for (const node of nodes) {
    if (node.kind === "text") {
      if (node.text.trim()) inline.push(node);
      else if (inline.length > 0) inline.push(node);
      continue;
    }
    const tag = node.tag;
    if (HEADING_TAGS[tag]) {
      flush();
      const runs: TextRun[] = [];
      collectRuns(node.children, {}, runs, false);
      const trimmed = trimRuns(runs);
      const level = HEADING_TAGS[tag] ?? 1;
      out.push({
        kind: `h${level}` as "h1" | "h2" | "h3",
        runs: trimmed,
        align: alignFor(node),
        ...(ctx.quote ? { quote: true } : {}),
      });
      continue;
    }
    if (tag === "p") {
      flush();
      const runs: TextRun[] = [];
      collectRuns(node.children, {}, runs, false);
      out.push({
        kind: "p",
        runs: trimRuns(runs),
        align: alignFor(node),
        ...(ctx.quote ? { quote: true } : {}),
      });
      continue;
    }
    if (tag === "ul" || tag === "ol") {
      flush();
      const start = Number.parseInt(node.attrs.start ?? "1", 10) || 1;
      let itemIndex = 0;
      for (const child of node.children) {
        if (child.kind !== "element" || child.tag !== "li") continue;
        const depth = ctx.listDepth + 1;
        const itemBlocks: DocBlock[] = [];
        collectBlocks(child.children, { ...ctx, listDepth: depth }, itemBlocks);
        const first = itemBlocks.find((block) => block.kind !== "hr" && !block.prefix && block.listDepth === undefined);
        if (first) {
          first.listDepth = depth;
          first.prefix = tag === "ol" ? `${start + itemIndex}. ` : "• ";
        }
        out.push(...itemBlocks);
        itemIndex += 1;
      }
      continue;
    }
    if (tag === "blockquote") {
      flush();
      collectBlocks(node.children, { ...ctx, quote: true }, out);
      continue;
    }
    if (tag === "pre") {
      flush();
      const runs: TextRun[] = [];
      collectRuns(node.children, { code: true, fontFamily: "Consolas", fontSizePt: 10.5 }, runs, true);
      out.push({ kind: "pre", runs: trimRuns(runs), ...(ctx.quote ? { quote: true } : {}) });
      continue;
    }
    if (tag === "hr") {
      flush();
      out.push({ kind: "hr", runs: [] });
      continue;
    }
    if (CONTAINER_TAGS.has(tag)) {
      flush();
      collectBlocks(node.children, ctx, out);
      continue;
    }
    inline.push(node);
  }
  flush();
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fontFor(word: string): string {
  return word.replace(/^['"]|['"]$/g, "") || "宋体";
}

function runXml(run: TextRun, defaults: RunDefaults): string {
  if (!run.text) return "";
  const font = fontFor(run.fontFamily ?? defaults.font);
  const size = Math.max(2, Math.round((run.fontSizePt ?? defaults.size) * 2));
  const bold = run.bold ?? defaults.bold ?? false;
  const rPr = [
    `<w:rFonts w:ascii="${xmlEscape(font)}" w:hAnsi="${xmlEscape(font)}" w:eastAsia="${xmlEscape(font)}" w:cs="${xmlEscape(font)}"/>`,
    bold ? "<w:b/><w:bCs/>" : "",
    run.italic ? "<w:i/><w:iCs/>" : "",
    run.strike ? "<w:strike/>" : "",
    run.color ? `<w:color w:val="${run.color}"/>` : "",
    `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`,
    run.underline ? '<w:u w:val="single"/>' : "",
    (run.shade || (run.code ? "F2F2F2" : "")) ? `<w:shd w:val="clear" w:color="auto" w:fill="${run.shade || "F2F2F2"}"/>` : "",
  ].join("");
  const parts = run.text.split("\n");
  const content = parts
    .map((part, index) => `${index > 0 ? "<w:br/>" : ""}${part ? `<w:t xml:space="preserve">${xmlEscape(part)}</w:t>` : ""}`)
    .join("");
  return `<w:r><w:rPr>${rPr}</w:rPr>${content}</w:r>`;
}

function aligned(value: Align | undefined): string {
  return value ? `<w:jc w:val="${value}"/>` : "";
}

function paragraphXml(block: DocBlock, title = false): string {
  if (block.kind === "hr") {
    return `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="B8B0A2"/></w:pBdr><w:spacing w:before="120" w:after="120"/></w:pPr></w:p>`;
  }
  const heading = block.kind === "h1" || block.kind === "h2" || block.kind === "h3";
  const defaults: RunDefaults = title
    ? { font: "黑体", size: 22, bold: true }
    : heading
      ? { font: "黑体", size: block.kind === "h1" ? 22 : block.kind === "h2" ? 18 : 15, bold: true }
      : block.kind === "pre"
        ? { font: "Consolas", size: 10.5 }
        : { font: "宋体", size: 12 };
  const runs: TextRun[] = [];
  if (block.prefix) runs.push({ text: block.prefix });
  runs.push(...block.runs);
  const rendered = runs.map((run) => runXml(run, defaults)).join("");
  const listDepth = block.listDepth ?? 0;
  const isCentered = block.align === "center" || block.align === "right";
  let indent = "";
  if (listDepth > 0) indent = `<w:ind w:left="${720 + (listDepth - 1) * 360}"/>`;
  else if (block.quote) indent = '<w:ind w:left="420"/>';
  else if (!title && !heading && block.kind !== "pre" && !isCentered) indent = '<w:ind w:firstLineChars="200"/>';
  const border = block.quote ? '<w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="C9BFA8"/></w:pBdr>' : "";
  const spacing = title
    ? '<w:spacing w:before="0" w:after="360"/>'
    : heading
      ? '<w:spacing w:before="240" w:after="120" w:line="300" w:lineRule="auto"/>'
      : block.kind === "pre"
        ? '<w:spacing w:before="120" w:after="120" w:line="240" w:lineRule="auto"/>'
        : '<w:spacing w:after="120" w:line="360" w:lineRule="auto"/>';
  const shading = block.kind === "pre" ? '<w:shd w:val="clear" w:color="auto" w:fill="F4F1EA"/>' : "";
  const classes = title ? '<w:jc w:val="center"/>' : aligned(block.align);
  return `<w:p><w:pPr>${heading || title ? "<w:keepNext/>" : ""}${border}${shading}${spacing}${indent}${classes}</w:pPr>${rendered}</w:p>`;
}

function documentXml(title: string, blocks: DocBlock[]): string {
  const titleBlock: DocBlock = { kind: "h1", runs: [{ text: title }] };
  const body = [
    paragraphXml(titleBlock, true),
    ...blocks.map((block) => paragraphXml(block)),
  ].join("");
  return `${XML_HEAD}<w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

/** 生成可被 Word / WPS 打开的独立文档 DOCX；直接保留当前编辑器的排版。 */
export function buildDocumentDocx(document: Pick<DocumentFile, "title" | "content">): Buffer {
  const title = document.title.replace(/\s+/g, " ").trim() || "未命名文档";
  const nodes = parseHtml(document.content || "");
  const blocks: DocBlock[] = [];
  collectBlocks(nodes, { quote: false, listDepth: 0 }, blocks);

  const documentPart = documentXml(title, blocks);
  const contentTypes = `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${DOCUMENT_DOCX_CONTENT_TYPE}.main+xml"/></Types>`;
  const rootRels = `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdMain" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  return zipStore([
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: rootRels },
    { name: "word/document.xml", data: documentPart },
  ]);
}
