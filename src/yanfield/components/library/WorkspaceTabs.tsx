"use client";

import Link from "next/link";
import { BookOpenText, FileText } from "lucide-react";
import { useT } from "@/lib/i18n";

/** 书架与独立文档共用的顶层切换。 */
export function WorkspaceTabs({ active }: { active: "library" | "documents" }) {
  const tr = useT();
  const tabs = [
    { key: "library", href: "/library", label: "我的书架", icon: BookOpenText },
    { key: "documents", href: "/documents", label: "我的文档", icon: FileText },
  ] as const;

  return (
    <nav aria-label={tr("写作空间")} className="mb-5 flex items-center gap-1 border-b border-line">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const selected = tab.key === active;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={selected ? "page" : undefined}
            className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-[12.5px] transition-colors ${
              selected ? "border-accent font-medium text-ink" : "border-transparent text-ink-3 hover:text-ink"
            }`}
          >
            <Icon className="size-3.5" aria-hidden />
            {tr(tab.label)}
          </Link>
        );
      })}
    </nav>
  );
}
