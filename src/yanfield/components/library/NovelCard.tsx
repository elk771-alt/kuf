"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, Download, Ellipsis, FolderOpen, GripVertical, Pencil, PenLine, Trash } from "lucide-react";
import { InkstoneMark } from "@/components/brand/InkstoneMark";
import { ContextMenu, Dropdown, IconButton, type DropdownItem } from "@/components/ui/kit";
import { coverImageName, isImageCover, resolveCoverStyle } from "@/lib/cover";
import { apiUrl } from "@/lib/client/api";
import { NOVEL_STATUS_LABEL } from "@/lib/types";
import { cn, formatRelativeTime, formatWords } from "@/lib/ui/cn";
import { useT } from "@/lib/i18n";
import { downloadNovelExport } from "./utils";
import { editorHref, type DropSide, type NovelListItem } from "./types";

export interface NovelCardProps {
  novel: NovelListItem;
  onDelete: (novel: NovelListItem) => void;
  onEdit?: (novel: NovelListItem) => void;
  /** 在 Finder 中打开作品文件夹（由书架页负责建目录与提示） */
  onOpenFolder?: (novel: NovelListItem) => void;
  /** 拖拽排序：不传则卡片不可拖 */
  dragging?: boolean;
  dropSide?: DropSide | null;
  onDragStart?: (event: React.DragEvent<HTMLElement>) => void;
  onDragOver?: (event: React.DragEvent<HTMLElement>) => void;
  onDrop?: (event: React.DragEvent<HTMLElement>) => void;
  onDragEnd?: () => void;
}

/** 书架作品卡片：封面渐变 + 汇总信息 + 操作菜单（按钮菜单与右键菜单共用一份）。 */
export function NovelCard({
  novel,
  onDelete,
  onEdit,
  onOpenFolder,
  dragging = false,
  dropSide = null,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: NovelCardProps) {
  const router = useRouter();
  const tr = useT();
  const cover = resolveCoverStyle(novel.coverKey);
  const [menuPoint, setMenuPoint] = React.useState<{ x: number; y: number } | null>(null);
  const closeMenu = React.useCallback(() => setMenuPoint(null), []);

  const menuItems: DropdownItem[] = [
    {
      label: tr("继续写作"),
      icon: <PenLine className="size-3.5" />,
      onSelect: () => router.push(editorHref(novel.id, novel.lastChapterId)),
      hint: novel.lastChapterId ? tr("最近一章") : undefined,
    },
    {
      label: tr("作品概览"),
      icon: <BookOpen className="size-3.5" />,
      onSelect: () => router.push(`/novel/${novel.id}`),
    },
    ...(onEdit
      ? [
          {
            label: tr("编辑信息"),
            icon: <Pencil className="size-3.5" />,
            onSelect: () => onEdit(novel),
          },
        ]
      : []),
    ...(onOpenFolder
      ? [
          {
            label: tr("打开作品文件夹"),
            icon: <FolderOpen className="size-3.5" />,
            onSelect: () => onOpenFolder(novel),
          },
        ]
      : []),
    {
      label: tr("导出 Markdown"),
      icon: <Download className="size-3.5" />,
      onSelect: () => downloadNovelExport(novel.id),
    },
    { separator: true },
    {
      label: tr("删除作品"),
      icon: <Trash className="size-3.5" />,
      danger: true,
      onSelect: () => onDelete(novel),
    },
  ];

  return (
    <article
      data-novel-id={novel.id}
      draggable={Boolean(onDragStart)}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onContextMenu={
        onDragStart
          ? (event) => {
              event.preventDefault();
              setMenuPoint({ x: event.clientX, y: event.clientY });
            }
          : undefined
      }
      className={cn(
        "group relative flex flex-col rounded-lg border border-line bg-surface p-2.5 shadow-xs transition-all duration-200 hover:-translate-y-1 hover:border-line-strong hover:shadow-float",
        onDragStart && "cursor-grab active:cursor-grabbing",
        dragging && "opacity-50",
      )}
    >
      {dropSide ? (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute -inset-x-1 z-20 h-0.5 rounded-full bg-accent",
            dropSide === "before" ? "-top-1" : "-bottom-1",
          )}
        />
      ) : null}

      {onDragStart ? (
        <span
          aria-hidden
          className="pointer-events-none absolute left-4 top-4 z-10 inline-flex size-6 items-center justify-center rounded-md bg-black/25 text-white/80 opacity-0 backdrop-blur transition-opacity duration-150 group-hover:opacity-100"
        >
          <GripVertical className="size-3.5" />
        </span>
      ) : null}

      <Link href={`/novel/${novel.id}`} className="block overflow-hidden rounded-md" draggable={false}>
        <div
          className="relative aspect-[4/5] overflow-hidden rounded-md transition-transform duration-300 group-hover:scale-[1.015]"
          style={{
            backgroundImage: `linear-gradient(145deg, ${cover.from}, ${cover.to})`,
            color: cover.ink,
          }}
        >
          {isImageCover(novel.coverKey) ? (
            <>
              <img
                src={apiUrl(`/api/covers/${coverImageName(novel.coverKey)}`)}
                alt=""
                draggable={false}
                className="absolute inset-0 h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/10 to-black/20" />
            </>
          ) : null}
          <div className="relative flex h-full flex-col p-3.5">
            <div className="flex items-center justify-between gap-2 pr-8 text-[11px] tracking-[0.14em] opacity-75">
              <span className="inline-flex min-w-0 items-center gap-1.5" title={tr("起笔")}>
                <InkstoneMark className="size-4 shrink-0 rounded-[4px]" />
              </span>
              <span className="shrink-0 tracking-[0.05em]">{tr(NOVEL_STATUS_LABEL[novel.status])}</span>
            </div>
            <h3 className="mt-3 line-clamp-4 font-serif text-[20px] leading-snug tracking-wide">
              {novel.title}
            </h3>
            {novel.subtitle ? (
              <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-5 opacity-80">{novel.subtitle}</p>
            ) : null}
            <div className="mt-auto flex flex-col items-start gap-1 pt-2 text-[12px] opacity-85">
              <span className="whitespace-nowrap rounded-full border border-current px-1.5 py-0.5">{tr(novel.genre)}</span>
              <span className="whitespace-nowrap text-[11px]">
                {tr("{volumes} 卷 · {chapters} 章", { volumes: novel.volumeCount ?? 0, chapters: novel.chapterCount ?? 0 })}
              </span>
            </div>
          </div>
        </div>
      </Link>

      <div className="absolute right-6 top-6 z-10">
        <Dropdown
          width={208}
          trigger={
            <IconButton label={tr("更多操作")} size="sm" className="bg-surface/85 text-ink-2 backdrop-blur hover:bg-surface">
              <Ellipsis className="size-4" />
            </IconButton>
          }
          items={menuItems}
        />
      </div>

      <ContextMenu point={menuPoint} items={menuItems} width={208} onClose={closeMenu} />

      <div className="flex flex-1 flex-col px-0.5 pt-2.5">
        <Link href={`/novel/${novel.id}`} className="truncate text-[13.5px] font-medium text-ink transition-colors hover:text-accent">
          {novel.title}
        </Link>
        <p className="mt-1 line-clamp-2 min-h-8 text-[11.5px] leading-4 text-ink-3">
          {novel.synopsis || tr("还没有简介，点开写两句梗概吧。")}
        </p>
        <div className="mt-2 flex items-center justify-between border-t border-line/70 pt-2 text-[10.5px] text-ink-3">
          <span className="inline-flex items-center gap-1">
            <PenLine className="size-3" aria-hidden />
            {tr("{words} 字", { words: formatWords(novel.wordCount ?? 0) })}
          </span>
          <span>{novel.updatedAt ? formatRelativeTime(novel.updatedAt) : "—"}</span>
        </div>
      </div>
    </article>
  );
}
