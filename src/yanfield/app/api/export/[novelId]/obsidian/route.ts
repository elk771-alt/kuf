import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { bad, handle, notFound, ok } from "@/lib/api-utils";
import * as repo from "@/lib/repo";
import { chapterToMarkdown, safeFileName } from "@/app/api/_lib/export";
import { readBody } from "@/app/api/_lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 把一本书按章导出为 Markdown 笔记，写进用户指定的 Obsidian 库目录。 */
export const POST = handle<{ novelId: string }>(async (request, { params }) => {
  const body = await readBody(request);
  const vaultRaw = typeof body.vaultPath === "string" ? body.vaultPath.trim() : "";
  if (!vaultRaw) return bad("请先填写 Obsidian 库的文件夹路径");
  if (!path.isAbsolute(vaultRaw)) return bad("请填写完整路径（以 / 开头）");
  if (vaultRaw.includes("\0")) return bad("路径不合法");

  const tree = repo.getNovelTree(params.novelId);
  if (!tree) return notFound("作品不存在");

  const bookDir = path.join(vaultRaw, "起笔", safeFileName(tree.novel.title));
  await mkdir(bookDir, { recursive: true });

  const chapters = [
    ...tree.volumes.flatMap((volume) => volume.chapters.map((chapter) => ({ chapter, volume: volume.title }))),
    ...tree.looseChapters.map((chapter) => ({ chapter, volume: "" })),
  ];

  const files: string[] = [];
  for (const [index, entry] of chapters.entries()) {
    const markdown = chapterToMarkdown(entry.chapter);
    const heading = `# ${entry.chapter.title || `第 ${index + 1} 章`}`;
    const meta = entry.volume ? `> 所属：${entry.volume}\n\n` : "";
    const fileName = `${String(index + 1).padStart(2, "0")}-${safeFileName(entry.chapter.title || "未命名章节")}.md`;
    await writeFile(path.join(bookDir, fileName), `${heading}\n\n${meta}${markdown}\n`, "utf8");
    files.push(fileName);
  }

  const index = [
    `# ${tree.novel.title}`,
    "",
    tree.novel.synopsis ? `> ${tree.novel.synopsis.replace(/\n+/g, " ")}\n` : "",
    "## 目录",
    "",
    ...chapters.map((entry, i) => `- [[${files[i].replace(/\.md$/, "")}|${entry.chapter.title || `第 ${i + 1} 章`}]]`),
    "",
  ].join("\n");
  await writeFile(path.join(bookDir, "索引.md"), index, "utf8");

  return ok({ dir: bookDir, files: files.length + 1 });
});

export const maxDuration = 60;
