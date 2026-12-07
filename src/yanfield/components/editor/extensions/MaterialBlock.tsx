"use client";

import * as React from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { GripVertical, Layers } from "lucide-react";
import { useT } from "@/lib/i18n";

/**
 * 章节里的联动素材块。拖动标题栏的把手可以整块上下移动；
 * 松手后把新的素材顺序发给写作页，写作页据此重连画布上的顺序线。
 */
function MaterialBlockView({ node, editor, getPos }: NodeViewProps) {
  const tr = useT();
  const title = String(node.attrs.materialTitle ?? "").trim();
  const materialId = String(node.attrs.materialId ?? "");
  const [dropSide, setDropSide] = React.useState<"before" | "after" | null>(null);

  const findBlock = (id: string) => {
    let found: { pos: number; node: typeof node } | null = null;
    editor.state.doc.descendants((child, pos) => {
      if (found) return false;
      if (child.type.name === "materialBlock" && String(child.attrs.materialId ?? "") === id) {
        found = { pos, node: child };
        return false;
      }
      return true;
    });
    return found;
  };

  const commitOrder = () => {
    const ids: string[] = [];
    editor.state.doc.descendants((child) => {
      if (child.type.name === "materialBlock") ids.push(String(child.attrs.materialId ?? ""));
    });
    window.dispatchEvent(new CustomEvent("clio:material-order", { detail: { ids } }));
  };

  const onDrop = (event: React.DragEvent<HTMLElement>) => {
    const draggedId = event.dataTransfer.getData("application/x-clio-material");
    setDropSide(null);
    if (!draggedId || draggedId === materialId) return;
    event.preventDefault();
    event.stopPropagation();
    const from = findBlock(draggedId);
    const targetPos = typeof getPos === "function" ? getPos() : null;
    if (!from || targetPos === null) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    let insertAt = targetPos + (after ? node.nodeSize : 0);
    const transaction = editor.state.tr;
    transaction.delete(from.pos, from.pos + from.node.nodeSize);
    if (from.pos < insertAt) insertAt -= from.node.nodeSize;
    transaction.insert(insertAt, from.node);
    editor.view.dispatch(transaction);
    commitOrder();
  };

  return (
    <NodeViewWrapper
      as="section"
      data-material-id={materialId}
      className={`yf-material-block my-4 rounded-md border bg-surface-2/30 ${
        dropSide === "before" ? "border-t-2 border-t-accent border-line/80" : dropSide === "after" ? "border-b-2 border-b-accent border-line/80" : "border-line/80"
      }`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("application/x-clio-material")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const rect = event.currentTarget.getBoundingClientRect();
        setDropSide(event.clientY > rect.top + rect.height / 2 ? "after" : "before");
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as globalThis.Node | null)) return;
        setDropSide(null);
      }}
      onDrop={onDrop}
    >
      <div contentEditable={false} className="flex select-none items-center gap-1.5 border-b border-line/70 px-2 py-2 text-[11px] text-ink-4">
        <button
          type="button"
          draggable
          aria-label={tr("拖动调整素材顺序")}
          title={tr("拖动调整素材顺序")}
          className="inline-flex cursor-grab items-center rounded p-0.5 text-ink-4 hover:bg-surface-2 hover:text-ink-2 active:cursor-grabbing"
          onDragStart={(event) => {
            event.dataTransfer.setData("application/x-clio-material", materialId);
            event.dataTransfer.effectAllowed = "move";
            setDropSide(null);
          }}
        >
          <GripVertical className="size-3.5" aria-hidden />
        </button>
        <Layers className="size-3.5 text-accent/80" aria-hidden />
        <span className="font-medium text-ink-3">{tr("素材")}</span>
        <span className="truncate text-ink-4">{title || tr("未命名素材")}</span>
        <span className="ml-auto shrink-0 text-[10.5px] text-ink-4/80">{tr("与素材池同步")}</span>
      </div>
      <div className="px-3 py-2">
        <NodeViewContent />
      </div>
    </NodeViewWrapper>
  );
}

/** 章节里的联动素材块：内容仍可编辑，保存时服务端把正文回写到素材。 */
export const MaterialBlock = Node.create({
  name: "materialBlock",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      materialId: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-material-id"),
        renderHTML: (attributes) => (attributes.materialId ? { "data-material-id": attributes.materialId } : {}),
      },
      materialTitle: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-material-title") ?? "",
        renderHTML: (attributes) => ({ "data-material-title": String(attributes.materialTitle ?? "") }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "section[data-material-id]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["section", mergeAttributes(HTMLAttributes), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MaterialBlockView);
  },
});
