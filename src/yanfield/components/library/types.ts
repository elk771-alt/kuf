import type { Novel } from "@/lib/types";

/** GET /api/novels 的列表项：契约保证附带汇总字段，这里仍设为可选以便容错。 */
export interface NovelListItem extends Novel {
  volumeCount?: number;
  chapterCount?: number;
  wordCount?: number;
  doneChapters?: number;
  lastChapterId?: string | null;
}

export interface NovelListResponse {
  items: NovelListItem[];
}

export interface NovelMeta {
  volumeCount: number;
  chapterCount: number;
  wordCount: number;
  doneChapters: number;
  lastChapterId: string | null;
}

export type SortKey = "custom" | "recent" | "created" | "words" | "title";

export const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "custom", label: "自定义顺序" },
  { value: "recent", label: "最近更新" },
  { value: "created", label: "创建时间" },
  { value: "words", label: "总字数" },
  { value: "title", label: "书名" },
];

/** 拖拽落点：放在目标卡片之前还是之后。 */
export type DropSide = "before" | "after";

export const GENRE_ALL = "all";

export function editorHref(id: string, lastChapterId?: string | null): string {
  return lastChapterId ? `/editor/${id}?chapterId=${lastChapterId}` : `/editor/${id}`;
}
