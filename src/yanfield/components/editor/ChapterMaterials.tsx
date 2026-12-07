"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, CornerDownRight, PencilLine, Scissors } from "lucide-react";
import { Button } from "@/components/ui/kit";
import type { GraphNode } from "@/lib/db/graph";
import { useT } from "@/lib/i18n";

export interface ChapterMaterialsProps {
  items: GraphNode[];
  busyId: string | null;
  onMove: (id: string, direction: -1 | 1) => void;
  onInsert: (id: string) => void;
  onDetach: (id: string) => void;
  onOpen: (id: string) => void;
}

/**
 * 写作页的「本章素材」：画布连线接进本章、尚未写入正文的素材。
 * 每一条都指向素材池里的同一篇文章；这里只显示摘录，不在本章改素材原文。
 */
export function ChapterMaterials({ items, busyId, onMove, onInsert, onDetach, onOpen }: ChapterMaterialsProps) {
  const tr = useT();
  if (items.length === 0) return null;
  return (
    <section className="mb-6 rounded-lg border border-dashed border-line bg-surface-2/35 p-3" aria-label={tr("本章素材")}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-[12.5px] font-medium text-ink-2">{tr("本章素材")}</span>
        <span className="text-[11px] text-ink-4">
          {tr("按画布连线顺序排列；写入正文后会变成与素材池同步的联动块。")}
        </span>
        <span className="ml-auto rounded-full bg-surface px-2 py-0.5 text-[10.5px] tabular-nums text-ink-4">
          {tr("{count} 条", { count: items.length })}
        </span>
      </div>
      <div className="mt-2.5 space-y-2">
        {items.map((item, index) => (
          <article key={item.id} className="rounded-md border border-line bg-surface p-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] tabular-nums text-ink-4">{index + 1}</span>
              <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">{item.title || tr("未命名素材")}</span>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-1.5 text-[11px]"
                disabled={index === 0}
                onClick={() => onMove(item.id, -1)}
                aria-label={tr("上移")}
              >
                <ArrowUp className="size-3.5" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-1.5 text-[11px]"
                disabled={index === items.length - 1}
                onClick={() => onMove(item.id, 1)}
                aria-label={tr("下移")}
              >
                <ArrowDown className="size-3.5" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-1.5 text-[11px]"
                onClick={() => onOpen(item.id)}
                aria-label={tr("打开素材写作页")}
              >
                <PencilLine className="size-3" />
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="h-6 px-2 text-[11px]"
                loading={busyId === item.id}
                onClick={() => onInsert(item.id)}
              >
                <CornerDownRight className="mr-1 size-3" />
                {tr("写入正文")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-1.5 text-[11px] text-ink-4 hover:text-danger"
                onClick={() => onDetach(item.id)}
                aria-label={tr("从本章移除这条连线")}
                disabled={busyId === item.id}
              >
                <Scissors className="size-3" />
              </Button>
            </div>
            {item.body ? (
              <p className="mt-1.5 line-clamp-2 text-[11.5px] leading-5 text-ink-4">{item.body}</p>
            ) : (
              <p className="mt-1.5 text-[11.5px] text-ink-4/80">{tr("这篇素材还没有正文。")}</p>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
