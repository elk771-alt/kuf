/**
 * 文档联动块的纯字符串工具。浏览器与宿主共用，不能依赖 node:sqlite。
 */

export interface LinkedDocument {
  id: string;
  title: string;
  content: string;
}

const DOCUMENT_SECTION = /<section\b[^>]*data-document-id="([^"]+)"[^>]*>[\s\S]*?<\/section>/g;
const BLOCK_ID = /\sdata-block-id\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const DOCUMENT_ID = /data-document-id="([^"]+)"/g;

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function openingTag(html: string): string {
  const end = html.indexOf(">");
  return end < 0 ? "" : html.slice(0, end + 1);
}

function attr(open: string, name: string): string {
  const match = new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, "i").exec(open);
  return match?.[1] ?? "";
}

export function documentSectionBody(html: string): string {
  const start = html.indexOf(">");
  const end = html.lastIndexOf("</section>");
  return start < 0 || end < start ? "" : html.slice(start + 1, end);
}

export function documentIdsInHtml(html: string): string[] {
  if (!html.includes("data-document-id")) return [];
  return [...new Set([...html.matchAll(DOCUMENT_SECTION)].map((match) => match[1]))];
}

/** 独立文档保存时不保留章节的块 ID，避免同一段落在不同章节里撞投影主键。 */
export function withoutDocumentBlockIds(html: string): string {
  return html.replace(BLOCK_ID, "");
}

/** 生成一个联动块；blockId 留空时由章节段落工具补上稳定 ID。 */
export function renderDocumentSection(doc: LinkedDocument, blockId = ""): string {
  return `<section data-document-id="${escapeAttr(doc.id)}" data-document-title="${escapeAttr(doc.title)}"${
    blockId ? ` data-block-id="${escapeAttr(blockId)}"` : ""
  }>${doc.content || "<p></p>"}</section>`;
}

/** 只替换指定文档的联动块，保留每章自己的 data-block-id。 */
export function replaceDocumentSections(html: string, doc: LinkedDocument): string {
  if (!html.includes("data-document-id")) return html;
  return html.replace(DOCUMENT_SECTION, (whole, id: string) => {
    if (id !== doc.id) return whole;
    return renderDocumentSection(doc, attr(openingTag(whole), "data-block-id"));
  });
}

/** 备份恢复时把章节里指向文档的引用一并改成新 ID。 */
export function remapDocumentIds(html: string, remap: (id: string) => string): string {
  if (!html.includes("data-document-id")) return html;
  return html.replace(DOCUMENT_ID, (_whole, id: string) => `data-document-id="${escapeAttr(remap(id))}"`);
}
