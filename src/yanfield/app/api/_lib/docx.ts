/** 极简 DOCX 生成：不引第三方库，按 OOXML 拼一个可被 Word/WPS 打开的包。 */
import type { Chapter, Novel } from "@/lib/types";
import { getTemplate} from "@/lib/templates";
import { resolveTemplate } from "@/lib/template-registry";
import { parseShotRows } from "./export";

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function para(text: string, options: { bold?: number; size?: number; font?: string; indent?: boolean; align?: "left" | "center" | "both"; before?: number } = {}): string {
  const size = options.size ?? 24;
  const font = options.font ?? "宋体";
  const runProps = `<w:rFonts w:eastAsia="${font}" w:ascii="${font}" w:hAnsi="${font}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>${options.bold ? "<w:b/>" : ""}`;
  const spacing = options.before
    ? `<w:spacing w:before="${options.before}" w:after="120"/>`
    : options.size && options.size >= 32
      ? '<w:spacing w:before="240" w:after="120"/>'
      : '<w:spacing w:line="360" w:lineRule="auto"/>';
  const indent = options.indent ? '<w:ind w:firstLineChars="200"/>' : "";
  const align = options.align === "center" ? '<w:jc w:val="center"/>' : "";
  return `<w:p><w:pPr>${spacing}${indent}${align}<w:rPr>${runProps}</w:rPr></w:pPr><w:r><w:rPr>${runProps}</w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
}

function htmlParagraphs(html: string): Array<{ tag: string; text: string }> {
  const result: Array<{ tag: string; text: string }> = [];
  for (const match of html.matchAll(/<(p|h1|h2|h3|h4|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
    const text = match[2]
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
      .replace(/\s+/g, " ")
      .trim();
    if (text) result.push({ tag: match[1], text });
  }
  return result;
}


const SHOT_HEADERS = ["镜头", "时长", "景别", "画面", "旁白/字幕", "音乐/音效"];
const SHOT_WIDTHS = [900, 800, 700, 3400, 1900, 1300];

function tableCell(text: string, width: number, bold = false): string {
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/>${bold ? "<w:b/>" : ""}</w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p></w:tc>`;
}

function tableRow(cells: string[], bold = false): string {
  return `<w:tr>${cells.map((cell, index) => tableCell(cell, SHOT_WIDTHS[index] ?? 1200, bold)).join("")}</w:tr>`;
}

function shotTable(rows: Array<Record<string, string>>): string {
  const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`;
  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("");
  const header = tableRow(SHOT_HEADERS, true);
  const body = rows.map((row) => tableRow([row.shot, row.duration, row.framing, row.visual, row.voice, row.music])).join("");
  return `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr><w:tblGrid>${SHOT_WIDTHS.map((width) => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid>${header}${body}</w:tbl>`;
}


const CN_DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
/** 1→「一」、12→「十二」、20→「二十」；论文/公文的节标题编号。 */
function chineseNumber(value: number): string {
  if (value <= 10) return value === 10 ? "十" : CN_DIGITS[value] ?? String(value);
  if (value < 20) return `十${CN_DIGITS[value - 10]}`;
  const tens = Math.floor(value / 10);
  const rest = value % 10;
  return `${CN_DIGITS[tens]}十${rest ? CN_DIGITS[rest] : ""}`;
}

function footerXml(): string {
  return `${XML_HEAD}<w:ftr ${W}><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`;
}

export function buildDocx(novel: Novel, chapters: Chapter[], title = novel.title): Buffer {
  const template = resolveTemplate(novel.templateId);
  const body: string[] = [];

  body.push(para(title, { bold: true, size: 44, font: "黑体", align: "center" }));
  if (novel.author) body.push(para(novel.author, { size: 24, align: "center" }));
  body.push(para(template.label, { size: 21, align: "center" }));
  if (novel.synopsis) body.push(para(novel.synopsis, { size: 21, align: "center" }));

  const kind = template.exportKind;
  const chapterTitle = kind === "screenplay" ? 30 : 32;
  const subhead = kind === "paper" || kind === "document" ? 30 : 28;

  chapters.forEach((chapter) => {
    let sectionNumber = 0;
    const numbered = kind === "paper" || kind === "document";
    body.push(para(chapter.title || "未命名", { bold: true, size: chapterTitle, font: "黑体", before: 360, align: "left" }));
    if (kind === "shots") {
      body.push(shotTable(parseShotRows(chapter) as unknown as Array<Record<string, string>>));
      body.push(para("", { size: 12 }));
      return;
    }
    htmlParagraphs(chapter.content).forEach((block) => {
      if (block.tag === "h1") {
        body.push(para(block.text, { bold: true, size: 32, font: "黑体", before: 240 }));
      } else if (block.tag === "h2") {
        // 剧本的场景标题、镜头表的镜号、论文的节标题，都各自加粗起行。
        const label = numbered ? `${chineseNumber(++sectionNumber)}、${block.text}` : block.text;
        body.push(para(label, { bold: true, size: subhead, font: "黑体", before: 240 }));
      } else if (block.tag === "h3") {
        body.push(para(block.text, { bold: true, size: 26, font: "黑体", before: 120 }));
      } else if (kind === "screenplay") {
        // 剧本对白：角色名与台词同段，保留行内换行，不首行缩进。
        body.push(para(block.text, { align: "left" }));
      } else {
        body.push(para(block.text, { indent: true }));
      }
    });
  });

  const document = `${XML_HEAD}<w:document ${W}><w:body>${body.join("")}<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter1"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const contentTypes = `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`;
  const rootRels = `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdMain" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const documentRels = `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdFooter1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>`;

  return zipStore([
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: rootRels },
    { name: "word/document.xml", data: document },
    { name: "word/_rels/document.xml.rels", data: documentRels },
    { name: "word/footer1.xml", data: footerXml() },
  ]);
}

let crcTable: number[] | null = null;
function crc32(buffer: Buffer): number {
  if (!crcTable) {
    crcTable = [];
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = (crc >>> 8) ^ (crcTable[(crc ^ buffer[i]) & 0xff] as number);
  return (crc ^ 0xffffffff) >>> 0;
}

/** 只用 store（不压缩）的 ZIP，够 Word 打开，也避免引 zlib 依赖。 */
export function zipStore(files: Array<{ name: string; data: string }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  files.forEach((file) => {
    const name = Buffer.from(file.name, "utf8");
    const data = Buffer.from(file.data, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  });

  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, ...centrals, end]);
}
