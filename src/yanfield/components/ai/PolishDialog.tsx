"use client";

import * as React from "react";
import { Sparkles } from "lucide-react";
import { Button, Dialog, Textarea } from "@/components/ui/kit";
import { handToAssistant } from "@/lib/editor/hand-off";
import { useT } from "@/lib/i18n";

const DIRECTIONS: Array<{ label: string; value: string }> = [
  { label: "更简洁", value: "更简洁，删掉多余修饰" },
  { label: "更有画面感", value: "更有画面感，多写动作与感官细节" },
  { label: "更口语", value: "更口语，像人物真的会说的话" },
  { label: "更克制", value: "更克制，不煽情，不解释情绪" },
  { label: "加强节奏", value: "加强节奏，把长句拆短" },
];

export interface PolishDialogProps {
  open: boolean;
  chapterId?: string | null;
  selection: string;
  onClose: () => void;
}

/**
 * 「润色」前的方向输入：默认只调整语言，作者可补充具体要求再交给右侧助手。
 * 从右键菜单或 AI 快捷任务进入时复用同一个对话框。
 */
export function PolishDialog({ open, chapterId, selection, onClose }: PolishDialogProps) {
  const tr = useT();
  const [direction, setDirection] = React.useState("");

  React.useEffect(() => {
    if (open) setDirection("");
  }, [open]);

  const start = () => {
    const text = selection.trim();
    if (!text) {
      onClose();
      return;
    }
    const base = "润色当前选中的段落，保持其余正文和人物事实不变。";
    handToAssistant({
      reference: chapterId ? { type: "chapter", id: chapterId, label: "当前章节" } : null,
      taskId: "shortcut-polish",
      taskLabel: tr("润色"),
      prompt: direction.trim() ? `${base}\n润色方向：${direction.trim()}` : base,
      selection: text,
      autoSend: true,
    });
    onClose();
  };

  const append = (value: string) => {
    setDirection((previous) => (previous.trim() ? `${previous.trim()}，${value}` : value));
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr("润色这段")}
      description={tr("告诉助手往哪个方向改；留空则只调整语言，保留原意与人物口吻。")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tr("取消")}
          </Button>
          <Button onClick={start} icon={<Sparkles className="size-3.5" />}>
            {tr("开始润色")}
          </Button>
        </>
      }
    >
      <Textarea
        label={tr("润色方向（可选）")}
        value={direction}
        onChange={(event) => setDirection(event.target.value)}
        placeholder={tr("例如：更克制，少形容词，多写动作和细节")}
        rows={3}
        autoFocus
      />
      <div className="mt-3 flex flex-wrap gap-1.5">
        {DIRECTIONS.map((item) => (
          <Button key={item.value} size="sm" variant="ghost" className="h-7 px-2 text-[12px]" onClick={() => append(item.value)}>
            {tr(item.label)}
          </Button>
        ))}
      </div>
    </Dialog>
  );
}
