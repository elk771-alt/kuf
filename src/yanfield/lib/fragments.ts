/** 碎片池的纯逻辑：把粘贴/导入的长文切成可单独整理的碎片。 */
export interface FragmentDraft {
  title: string;
  body: string;
}

export const MAX_FRAGMENT_BODY = 20000;
export const MAX_IMPORT_FRAGMENTS = 200;

function draftTitle(body: string): string {
  const firstLine = body.split(/\n/).map((line) => line.trim()).find(Boolean) ?? "";
  if (!firstLine) return "";
  return firstLine.length > 24 ? `${firstLine.slice(0, 24)}…` : firstLine;
}

/** 空行分段；过短的段落并回上一段，避免把对白拆成一堆孤句。 */
export function splitFragmentText(text: string, limit = MAX_IMPORT_FRAGMENTS): FragmentDraft[] {
  const chunks = text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);

  // 空行已经表达了作者的段落意图，不再按长短合并，避免把对白粘成一团。
  return chunks
    .filter((chunk) => chunk.length >= 2)
    .slice(0, limit)
    .map((body) => ({ title: draftTitle(body), body: body.slice(0, MAX_FRAGMENT_BODY) }));
}
