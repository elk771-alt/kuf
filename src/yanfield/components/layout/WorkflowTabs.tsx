"use client";

import Link from "next/link";
import { Boxes, LayoutDashboard, PenLine, Printer, ScanText } from "lucide-react";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";

export type WorkflowKey = "overview" | "canvas" | "editor" | "review" | "export";

const ITEMS: Array<{ key: WorkflowKey; label: string; icon: typeof LayoutDashboard; href: (novelId: string) => string }> = [
  { key: "overview", label: "概览", icon: LayoutDashboard, href: (id) => `/novel/${id}` },
  { key: "canvas", label: "素材场", icon: Boxes, href: (id) => `/canvas/${id}` },
  { key: "editor", label: "写作", icon: PenLine, href: (id) => `/editor/${id}` },
  { key: "review", label: "校对", icon: ScanText, href: (id) => `/review/${id}` },
  { key: "export", label: "输出", icon: Printer, href: (id) => `/export/${id}` },
];

/**
 * 作品流水线导航：素材场 → 写作 → 校对 → 输出。
 * 概览、写作、素材场、校对、输出五个页面都放同一排，避免只能在写作页切换。
 */
export function WorkflowTabs({
  novelId,
  active,
  className,
  compact = false,
}: {
  novelId: string;
  active: WorkflowKey;
  className?: string;
  compact?: boolean;
}) {
  const tr = useT();
  return (
    <nav aria-label={tr("写作流程")} className={cn("flex items-center gap-0.5 overflow-x-auto", className)}>
      {ITEMS.map((item) => {
        const selected = item.key === active;
        const Icon = item.icon;
        return (
          <Link
            key={item.key}
            href={item.href(novelId)}
            aria-current={selected ? "page" : undefined}
            className={cn(
              "relative inline-flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 text-[13px] transition-colors",
              compact ? "py-1.5" : "py-2",
              selected
                ? "border-accent font-medium text-ink"
                : "border-transparent text-ink-3 hover:border-line hover:text-ink-2",
            )}
          >
            <Icon className="size-3.5" />
            {tr(item.label)}
          </Link>
        );
      })}
    </nav>
  );
}
