"use client";

import * as React from "react";
import { apiDelete, apiPost, apiUrl } from "@/lib/client/api";
import { coverImageName, customCoverKey, isImageCover, resolveCoverStyle } from "@/lib/cover";
import { COVER_STYLES } from "@/lib/types";
import { cn } from "@/lib/ui/cn";
import { useT } from "@/lib/i18n";

export function CoverPicker({
  value,
  onChange,
  novelId,
}: {
  value: string;
  onChange: (coverKey: string) => void;
  /** 已在编辑已有作品时，上传后立刻写入；新建时先记 dataURL，创建成功后再上传。 */
  novelId?: string;
}) {
  const tr = useT();
  const resolved = resolveCoverStyle(value);
  const presetKey = COVER_STYLES[value] ? value : "";
  const fileRef = React.useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const imageSrc = value.startsWith("data:image/")
    ? value
    : isImageCover(value)
      ? apiUrl(`/api/covers/${coverImageName(value)}`)
      : "";

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (file.size > 3 * 1024 * 1024) {
      setError(tr("封面图片请控制在 3MB 以内"));
      return;
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(new Error(tr("读取图片失败")));
      reader.readAsDataURL(file);
    });
    if (!dataUrl.startsWith("data:image/")) {
      setError(tr("请选择 PNG、JPEG 或 WebP 图片"));
      return;
    }
    if (!novelId) {
      onChange(dataUrl);
      return;
    }
    setBusy(true);
    try {
      const result = await apiPost<{ coverKey: string }>(`/api/novels/${novelId}/cover`, { image: dataUrl });
      onChange(result.coverKey);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tr("上传失败"));
    } finally {
      setBusy(false);
    }
  };

  const clearImage = async () => {
    setError(null);
    if (novelId && isImageCover(value)) {
      setBusy(true);
      try {
        await apiDelete(`/api/novels/${novelId}/cover`);
      } catch {
        /* 删除失败仍回到默认底色，下次保存覆盖 */
      } finally {
        setBusy(false);
      }
    }
    onChange("ink");
  };

  const setCustom = (from: string, to: string) => {
    onChange(customCoverKey(from, to));
  };

  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-[13px] font-medium text-ink-2">{tr("封面")}</legend>
      <div className="mb-2.5 flex items-center gap-2.5">
        <div className="flex h-14 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-surface-2">
          {imageSrc ? <img src={imageSrc} alt="" className="h-full w-full object-cover" /> : <span className="text-[10px] text-ink-4">{tr("底色")}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            className="rounded-md border border-line bg-surface px-2.5 py-1 text-[12px] text-ink-2 transition-colors hover:border-line-strong hover:text-ink disabled:opacity-50"
          >
            {busy ? tr("上传中…") : imageSrc ? tr("换一张") : tr("上传图片")}
          </button>
          {imageSrc ? (
            <button
              type="button"
              onClick={() => void clearImage()}
              className="rounded-md px-1.5 py-1 text-[12px] text-ink-3 transition-colors hover:text-danger"
            >
              {tr("移除图片")}
            </button>
          ) : null}
          <span className="text-[11px] text-ink-4">{tr("PNG / JPEG / WebP，3MB 以内")}</span>
        </div>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(event) => {
          void pickFile(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      {error ? <p className="mb-2 text-[11.5px] text-danger">{error}</p> : null}
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(COVER_STYLES).map(([key, style]) => {
          const selected = presetKey === key;
          return (
            <button
              key={key}
              type="button"
              aria-label={tr(style.label)}
              aria-pressed={selected}
              title={tr(style.label)}
              onClick={() => onChange(key)}
              className={cn(
                "h-9 w-11 rounded-md border border-black/10 shadow-xs transition-transform duration-150 hover:scale-105",
                selected && "ring-2 ring-accent ring-offset-2 ring-offset-surface",
              )}
              style={{ backgroundImage: `linear-gradient(145deg, ${style.from}, ${style.to})` }}
            />
          );
        })}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[12px] text-ink-3">
        <span>{tr("自定义")}</span>
        <label className="inline-flex items-center gap-1.5">
          {tr("起始")}
          <input
            type="color"
            aria-label={tr("封面起始色")}
            value={resolved.from}
            onChange={(event) => setCustom(event.target.value, resolved.to)}
            className="h-7 w-9 cursor-pointer rounded-sm border border-line bg-transparent p-0.5"
          />
        </label>
        <label className="inline-flex items-center gap-1.5">
          {tr("结束")}
          <input
            type="color"
            aria-label={tr("封面结束色")}
            value={resolved.to}
            onChange={(event) => setCustom(resolved.from, event.target.value)}
            className="h-7 w-9 cursor-pointer rounded-sm border border-line bg-transparent p-0.5"
          />
        </label>
        <span
          className="inline-flex h-7 min-w-16 items-center justify-center rounded-sm px-2 text-[11px]"
          style={{
            backgroundImage: `linear-gradient(145deg, ${resolved.from}, ${resolved.to})`,
            color: resolved.ink,
          }}
        >
          {tr(resolved.label)}
        </span>
      </div>
    </fieldset>
  );
}
