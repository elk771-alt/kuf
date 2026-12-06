import { all, run, type Row } from "./index";
import type { BlockRow } from "@/lib/blocks";

/** 章节段落投影：正文每次保存时重建，供脑图、检索与顺序调整使用。 */
export interface ChapterBlockRow {
  id: string;
  chapterId: string;
  ordinal: number;
  type: string;
  preview: string;
  hash: string;
  updatedAt: string;
}

function toRow(row: Row): ChapterBlockRow {
  return {
    id: String(row.id),
    chapterId: String(row.chapter_id),
    ordinal: Number(row.ordinal),
    type: String(row.block_type),
    preview: String(row.text_preview),
    hash: String(row.text_hash),
    updatedAt: String(row.updated_at),
  };
}

export function listChapterBlocks(chapterId: string): ChapterBlockRow[] {
  return all<Row>(
    "SELECT * FROM chapter_blocks WHERE chapter_id = ? ORDER BY ordinal",
    [chapterId],
  ).map(toRow);
}

/** 调用方负责事务：重建该章的块投影。 */
export function replaceChapterBlocks(chapterId: string, rows: readonly BlockRow[], at: string): void {
  run("DELETE FROM chapter_blocks WHERE chapter_id = ?", [chapterId]);
  const insert = "INSERT INTO chapter_blocks (id, chapter_id, ordinal, block_type, text_preview, text_hash, updated_at) VALUES (?,?,?,?,?,?,?)";
  rows.forEach((row) => {
    run(insert, [row.id, chapterId, row.ordinal, row.type, row.preview, row.hash, at]);
  });
}

export function countChapterBlocks(chapterId: string): number {
  const row = all<Row>("SELECT COUNT(*) AS n FROM chapter_blocks WHERE chapter_id = ?", [chapterId])[0];
  return Number(row?.n ?? 0);
}
