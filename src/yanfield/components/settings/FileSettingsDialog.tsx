"use client";

import { Dialog } from "@/components/ui/kit";
import { useT } from "@/lib/i18n";
import { FilesSection } from "./FilesSection";

/** 写作台顶栏的快捷入口：不离开正文就能改作品文件夹、打开或导出。 */
export function FileSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tr = useT();
  return (
    <Dialog open={open} onClose={onClose} title={tr("本地文件")} description={tr("作品文件夹的位置与管理")} width={620}>
      <FilesSection />
    </Dialog>
  );
}
