import type { DropSide, NovelListItem } from "./types";
import { apiPost, apiUrl } from "@/lib/client/api";

/** 触发浏览器下载导出文件（GET /api/export/[novelId] 返回 attachment）。 */
export function downloadNovelExport(
  novelId: string,
  options: { format?: "md" | "txt" | "fountain"; scope?: "book" | "chapter" | "volume" } = {},
): void {
  const params = new URLSearchParams({ format: options.format ?? "md", scope: options.scope ?? "book" });
  const href = apiUrl(`/api/export/${novelId}?${params.toString()}`);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/** 先在磁盘上建好（或确认）作品文件夹，再交给宿主在 Finder 中打开。 */
export async function openNovelFolder(novelId: string): Promise<void> {
  const { dir } = await apiPost<{ dir: string }>(`/api/novels/${novelId}/folder`);
  await apiPost("/api/files/reveal", { path: dir });
}

/** 从 novels 列表过滤 + 排序（前端本地处理）。 */
export function filterAndSortNovels(
  items: NovelListItem[],
  options: { search: string; genre: string; sort: string },
): NovelListItem[] {
  const keyword = options.search.trim().toLowerCase();
  const filtered = items.filter((novel) => {
    if (options.genre !== "all" && novel.genre !== options.genre) return false;
    if (!keyword) return true;
    const haystack = `${novel.title} ${novel.subtitle} ${novel.synopsis} ${novel.genre}`.toLowerCase();
    return haystack.includes(keyword);
  });

  const byRecent = (novel: NovelListItem) => novel.lastOpenedAt ?? novel.updatedAt;
  return [...filtered].sort((a, b) => {
    switch (options.sort) {
      case "custom":
        return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.createdAt.localeCompare(b.createdAt);
      case "created":
        return b.createdAt.localeCompare(a.createdAt);
      case "words":
        return (b.wordCount ?? 0) - (a.wordCount ?? 0);
      case "title":
        return a.title.localeCompare(b.title, "zh-CN");
      case "recent":
      default:
        return byRecent(b).localeCompare(byRecent(a));
    }
  });
}

/** 把拖拽中的作品插到目标作品之前/之后，返回新的完整顺序。 */
export function moveNovel(
  items: NovelListItem[],
  draggedId: string,
  targetId: string,
  side: DropSide,
): NovelListItem[] {
  if (draggedId === targetId) return items;
  const from = items.findIndex((novel) => novel.id === draggedId);
  if (from < 0) return items;
  const next = [...items];
  const [moved] = next.splice(from, 1);
  const target = next.findIndex((novel) => novel.id === targetId);
  if (target < 0) return items;
  next.splice(target + (side === "after" ? 1 : 0), 0, moved);
  return next;
}
