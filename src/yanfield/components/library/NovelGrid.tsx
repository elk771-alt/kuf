"use client";

import * as React from "react";
import { Skeleton } from "@/components/ui/kit";
import { NovelCard } from "./NovelCard";
import type { DropSide, NovelListItem } from "./types";

export interface NovelGridProps {
  items: NovelListItem[];
  onDelete: (novel: NovelListItem) => void;
  onEdit?: (novel: NovelListItem) => void;
  onOpenFolder?: (novel: NovelListItem) => void;
  /** 拖拽松手后回调：把 draggedId 插到 targetId 之前/之后 */
  onReorder?: (draggedId: string, targetId: string, side: DropSide) => void;
}

/** 作品卡片栅格。传入 onReorder 后卡片可拖拽换序。 */
export function NovelGrid({ items, onDelete, onEdit, onOpenFolder, onReorder }: NovelGridProps) {
  const [dragId, setDragId] = React.useState<string | null>(null);
  const [over, setOver] = React.useState<{ id: string; side: DropSide } | null>(null);

  const sideOf = (event: React.DragEvent<HTMLElement>): DropSide => {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientX < rect.left + rect.width / 2 ? "before" : "after";
  };

  const handleDragStart = (novel: NovelListItem) => (event: React.DragEvent<HTMLElement>) => {
    setDragId(novel.id);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", novel.id);
  };

  const handleDragOver = (novel: NovelListItem) => (event: React.DragEvent<HTMLElement>) => {
    if (!dragId || dragId === novel.id) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const side = sideOf(event);
    if (!over || over.id !== novel.id || over.side !== side) setOver({ id: novel.id, side });
  };

  const handleDrop = (novel: NovelListItem) => (event: React.DragEvent<HTMLElement>) => {
    if (!dragId) return;
    event.preventDefault();
    const draggedId = dragId;
    const side = sideOf(event);
    setDragId(null);
    setOver(null);
    if (draggedId === novel.id) return;
    onReorder?.(draggedId, novel.id, side);
  };

  const handleDragEnd = () => {
    setDragId(null);
    setOver(null);
  };

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
      {items.map((novel) => (
        <NovelCard
          key={novel.id}
          novel={novel}
          onDelete={onDelete}
          onEdit={onEdit}
          onOpenFolder={onOpenFolder}
          dragging={dragId === novel.id}
          dropSide={over?.id === novel.id ? over.side : null}
          onDragStart={onReorder ? handleDragStart(novel) : undefined}
          onDragOver={onReorder ? handleDragOver(novel) : undefined}
          onDrop={onReorder ? handleDrop(novel) : undefined}
          onDragEnd={onReorder ? handleDragEnd : undefined}
        />
      ))}
    </div>
  );
}

/** 栅格加载态。 */
export function NovelGridSkeleton({ count = 10 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="rounded-lg border border-line bg-surface p-2.5">
          <Skeleton className="aspect-[4/5] w-full rounded-md" />
          <Skeleton className="mt-3 h-3.5 w-2/3" />
          <Skeleton className="mt-2 h-3 w-full" />
          <Skeleton className="mt-1.5 h-3 w-4/5" />
        </div>
      ))}
    </div>
  );
}
