import { cn } from "@/lib/ui/cn";
import { useT } from "@/lib/i18n";

/**
 * 起笔标识：一支蓝色的笔，落下一道笔锋。
 * 内联矢量，不请求 /logo.svg（那个路径属于 Harness 宿主）。
 */
export function InkstoneMark({ className }: { className?: string }) {
  const tr = useT();
  return (
    <svg viewBox="0 0 64 64" role="img" aria-label={tr("起笔 Clio")} className={cn("object-contain", className)}>
      <rect x="2.5" y="2.5" width="59" height="59" rx="15" fill="#eef4ff" stroke="#c7d8f4" strokeWidth="1.5" />
      <g transform="rotate(-40 32 32)">
        <rect x="26.5" y="7" width="11" height="34" rx="4" fill="#2f6fed" />
        <rect x="26.5" y="7" width="11" height="12" rx="4" fill="#7fb0ff" />
        <rect x="26.5" y="39.5" width="11" height="3.5" fill="#16357a" />
        <path d="M26.5 43h11L32 56.5Z" fill="#0e2350" />
        <path d="M30.2 47.5h3.6L32 51.6Z" fill="#2f6fed" />
      </g>
      <path d="M17 49c5.5 2.4 11.5 2.9 17.5 1.4" fill="none" stroke="#2f6fed" strokeWidth="2.2" strokeLinecap="round" opacity="0.55" />
    </svg>
  );
}
