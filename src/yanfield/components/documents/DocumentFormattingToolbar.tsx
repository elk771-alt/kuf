"use client";

import * as React from "react";
import type { Editor } from "@tiptap/react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Highlighter,
  Italic,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Underline,
  Undo2,
} from "lucide-react";
import { useT } from "@/lib/i18n";

const FONT_FAMILIES = [
  { label: "宋体", value: "SimSun, Songti SC, serif" },
  { label: "黑体", value: "SimHei, Heiti SC, sans-serif" },
  { label: "楷体", value: "KaiTi, Kaiti SC, serif" },
  { label: "仿宋", value: "FangSong, STFangsong, serif" },
  { label: "微软雅黑", value: "Microsoft YaHei, PingFang SC, sans-serif" },
  { label: "Arial", value: "Arial, sans-serif" },
  { label: "Georgia", value: "Georgia, serif" },
] as const;

const FONT_SIZES = ["10.5", "12", "14", "16", "18", "22", "26", "32"] as const;

function normalized(value: string | undefined): string {
  return (value ?? "").replace(/["']/g, "").replace(/\s+/g, "").toLowerCase();
}

function ToolButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`inline-flex size-8 shrink-0 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 disabled:cursor-not-allowed disabled:opacity-35 ${
        active ? "bg-accent/10 text-accent" : "text-ink-3 hover:bg-paper hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

/** 文档正文工具条：只操作 Tiptap 的 marks/节点，保存后仍是可同步的 HTML。 */
export function DocumentFormattingToolbar({ editor }: { editor: Editor | null }) {
  const tr = useT();
  if (!editor) return null;

  const blockValue = editor.isActive("heading", { level: 1 })
    ? "1"
    : editor.isActive("heading", { level: 2 })
      ? "2"
      : editor.isActive("heading", { level: 3 })
        ? "3"
        : "paragraph";
  const fontFamily = String(editor.getAttributes("textStyle").fontFamily ?? "");
  const fontValue = FONT_FAMILIES.find((font) => normalized(font.value) === normalized(fontFamily))?.value ?? "";
  const fontSize = String(editor.getAttributes("textStyle").fontSize ?? "");
  const sizeValue = FONT_SIZES.find((size) => normalized(`${size}pt`) === normalized(fontSize)) ?? "";
  const alignment = editor.isActive({ textAlign: "center" })
    ? "center"
    : editor.isActive({ textAlign: "right" })
      ? "right"
      : editor.isActive({ textAlign: "justify" })
        ? "justify"
        : "left";

  const button = (label: string, icon: React.ReactNode, onClick: () => void, active?: boolean, disabled?: boolean) => (
    <ToolButton label={tr(label)} active={active} disabled={disabled} onClick={onClick}>
      {icon}
    </ToolButton>
  );

  return (
    <div role="toolbar" aria-label={tr("排版工具栏")} className="flex flex-wrap items-center gap-1 px-1 py-1.5">
      <select
        aria-label={tr("段落样式")}
        title={tr("段落样式")}
        value={blockValue}
        onChange={(event) => {
          const value = event.target.value;
          if (value === "paragraph") editor.chain().focus().setParagraph().run();
          else editor.chain().focus().setHeading({ level: Number(value) as 1 | 2 | 3 }).run();
        }}
        className="h-8 rounded-md border border-line bg-paper px-2 text-[12px] text-ink-2 outline-none hover:border-ink-4 focus-visible:ring-2 focus-visible:ring-accent/30"
      >
        <option value="paragraph">{tr("正文")}</option>
        <option value="1">{tr("标题 1")}</option>
        <option value="2">{tr("标题 2")}</option>
        <option value="3">{tr("标题 3")}</option>
      </select>

      <select
        aria-label={tr("字体")}
        title={tr("字体")}
        value={fontValue}
        onChange={(event) => {
          if (event.target.value) editor.chain().focus().setFontFamily(event.target.value).run();
          else editor.chain().focus().unsetFontFamily().run();
        }}
        className="h-8 max-w-[8.5rem] rounded-md border border-line bg-paper px-2 text-[12px] text-ink-2 outline-none hover:border-ink-4 focus-visible:ring-2 focus-visible:ring-accent/30"
      >
        <option value="">{tr("默认字体")}</option>
        {FONT_FAMILIES.map((font) => (
          <option key={font.value} value={font.value}>
            {tr(font.label)}
          </option>
        ))}
      </select>

      <select
        aria-label={tr("字号")}
        title={tr("字号")}
        value={sizeValue}
        onChange={(event) => {
          if (event.target.value) editor.chain().focus().setFontSize(`${event.target.value}pt`).run();
          else editor.chain().focus().unsetFontSize().run();
        }}
        className="h-8 rounded-md border border-line bg-paper px-2 text-[12px] text-ink-2 outline-none hover:border-ink-4 focus-visible:ring-2 focus-visible:ring-accent/30"
      >
        <option value="">{tr("默认字号")}</option>
        {FONT_SIZES.map((size) => (
          <option key={size} value={size}>
            {size} pt
          </option>
        ))}
      </select>

      <span className="mx-0.5 h-5 w-px shrink-0 bg-line" aria-hidden />
      {button("加粗", <Bold className="size-4" aria-hidden />, () => editor.chain().focus().toggleBold().run(), editor.isActive("bold"))}
      {button("斜体", <Italic className="size-4" aria-hidden />, () => editor.chain().focus().toggleItalic().run(), editor.isActive("italic"))}
      {button("下划线", <Underline className="size-4" aria-hidden />, () => editor.chain().focus().toggleUnderline().run(), editor.isActive("underline"))}
      {button("删除线", <Strikethrough className="size-4" aria-hidden />, () => editor.chain().focus().toggleStrike().run(), editor.isActive("strike"))}
      {button("高亮", <Highlighter className="size-4" aria-hidden />, () => editor.chain().focus().toggleHighlight().run(), editor.isActive("highlight"))}

      <span className="mx-0.5 h-5 w-px shrink-0 bg-line" aria-hidden />
      {button("左对齐", <AlignLeft className="size-4" aria-hidden />, () => editor.chain().focus().unsetTextAlign().run(), alignment === "left")}
      {button("居中", <AlignCenter className="size-4" aria-hidden />, () => editor.chain().focus().setTextAlign("center").run(), alignment === "center")}
      {button("右对齐", <AlignRight className="size-4" aria-hidden />, () => editor.chain().focus().setTextAlign("right").run(), alignment === "right")}
      {button("两端对齐", <AlignJustify className="size-4" aria-hidden />, () => editor.chain().focus().setTextAlign("justify").run(), alignment === "justify")}

      <span className="mx-0.5 h-5 w-px shrink-0 bg-line" aria-hidden />
      {button("无序列表", <List className="size-4" aria-hidden />, () => editor.chain().focus().toggleBulletList().run(), editor.isActive("bulletList"))}
      {button("有序列表", <ListOrdered className="size-4" aria-hidden />, () => editor.chain().focus().toggleOrderedList().run(), editor.isActive("orderedList"))}
      {button("引用", <Quote className="size-4" aria-hidden />, () => editor.chain().focus().toggleBlockquote().run(), editor.isActive("blockquote"))}
      {button("分隔线", <Minus className="size-4" aria-hidden />, () => editor.chain().focus().setHorizontalRule().run())}

      <span className="mx-0.5 h-5 w-px shrink-0 bg-line" aria-hidden />
      {button("清除格式", <RemoveFormatting className="size-4" aria-hidden />, () => editor.chain().focus().unsetAllMarks().clearNodes().unsetTextAlign().run())}
      {button("撤销", <Undo2 className="size-4" aria-hidden />, () => editor.chain().focus().undo().run(), undefined, !editor.can().undo())}
      {button("重做", <Redo2 className="size-4" aria-hidden />, () => editor.chain().focus().redo().run(), undefined, !editor.can().redo())}
    </div>
  );
}
