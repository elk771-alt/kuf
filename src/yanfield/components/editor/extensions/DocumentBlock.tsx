"use client";

import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { FileText, Unlink } from "lucide-react";
import { useT } from "@/lib/i18n";

/**
 * 章节正文里指向独立文档的联动块。块的正文是一份缓存：保存时服务端以
 * 文档正文为准重新填入，其他嵌入同一文档的章节也会一起更新。
 */
function DocumentBlockView({ node, editor, getPos }: NodeViewProps) {
  const tr = useT();
  const documentId = String(node.attrs.documentId ?? "");
  const title = String(node.attrs.documentTitle ?? "").trim();

  const removeBlock = () => {
    if (typeof getPos !== "function") return;
    const pos = getPos();
    if (typeof pos !== "number") return;
    editor.chain().focus().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
  };

  return (
    <NodeViewWrapper
      as="section"
      data-document-id={documentId}
      data-document-title={title}
      className="yf-document-block my-4 rounded-md border border-line/80 bg-surface-2/30"
    >
      <div contentEditable={false} className="flex select-none items-center gap-1.5 border-b border-line/70 px-2 py-2 text-[11px] text-ink-4">
        <FileText className="size-3.5 text-accent/80" aria-hidden />
        <span className="font-medium text-ink-3">{tr("文档")}</span>
        <span className="truncate text-ink-4">{title || tr("未命名文档")}</span>
        <span className="ml-auto shrink-0 text-[10.5px] text-ink-4/80">{tr("与文档双向同步")}</span>
        <button
          type="button"
          aria-label={tr("从章节中移除文档块")}
          title={tr("从章节中移除文档块")}
          className="inline-flex shrink-0 items-center rounded p-0.5 text-ink-4 hover:bg-surface-2 hover:text-danger"
          onClick={removeBlock}
        >
          <Unlink className="size-3.5" aria-hidden />
        </button>
      </div>
      <div className="px-3 py-2">
        <NodeViewContent />
      </div>
    </NodeViewWrapper>
  );
}

export const DocumentBlock = Node.create({
  name: "documentBlock",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      documentId: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-document-id"),
        renderHTML: (attributes) => (attributes.documentId ? { "data-document-id": attributes.documentId } : {}),
      },
      documentTitle: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-document-title") ?? "",
        renderHTML: (attributes) => ({ "data-document-title": String(attributes.documentTitle ?? "") }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "section[data-document-id]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["section", mergeAttributes(HTMLAttributes), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(DocumentBlockView);
  },
});
