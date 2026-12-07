"use client";

import * as React from "react";
import { EditorWorkbench } from "@/components/editor/EditorWorkbench";

interface EditorPageProps {
  params: Promise<{ novelId: string }>;
  searchParams: Promise<{ chapterId?: string | string[]; materialId?: string | string[] }>;
}

/**
 * 写作台页面。
 * Next 15 的 params 是 Promise：客户端组件用 React.use() 解包。
 */
export default function EditorPage({ params, searchParams }: EditorPageProps) {
  const { novelId } = React.use(params);
  const search = React.use(searchParams);
  const chapterId = Array.isArray(search.chapterId) ? search.chapterId[0] : search.chapterId;
  const materialId = Array.isArray(search.materialId) ? search.materialId[0] : search.materialId;
  return (
    <EditorWorkbench
      key={novelId}
      novelId={novelId}
      initialChapterId={chapterId?.trim() || null}
      initialMaterialId={materialId?.trim() || null}
    />
  );
}
