"use client";

import * as React from "react";
import { MindMapWorkbench } from "@/components/mindmap/MindMapWorkbench";

interface MindMapPageProps {
  params: Promise<{ novelId: string }>;
}

/** 结构脑图页面：作品 → 卷 → 章 → 段落。 */
export default function MindMapPage({ params }: MindMapPageProps) {
  const { novelId } = React.use(params);
  return <MindMapWorkbench novelId={novelId} />;
}
