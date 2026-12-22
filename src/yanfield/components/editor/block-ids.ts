import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { newBlockId } from "@/lib/blocks";

/**
 * 给正文顶层块（段落、标题、引用、列表、代码块、分割线）挂一个稳定的 `data-block-id`。
 *
 * 为什么要它：脑图与正文以「块」为同步单位，换序时靠 ID 认段落。
 * 载入旧文档时自动补 ID，序列化时随 HTML 写回，之后每次保存都保持同一个 ID。
 */

const BLOCK_NODE_TYPES = [
  "paragraph",
  "heading",
  "blockquote",
  "bulletList",
  "orderedList",
  "codeBlock",
  "horizontalRule",
  "materialBlock",
  "documentBlock",
];

function withMissingIds(state: EditorState) {
  const tr = state.tr;
  let changed = false;
  state.doc.forEach((node, offset) => {
    if (node.attrs.blockId) return;
    tr.setNodeMarkup(offset, undefined, { ...node.attrs, blockId: newBlockId() });
    changed = true;
  });
  return changed ? tr : null;
}

export const BlockIds = Extension.create({
  name: "clioBlockIds",

  addGlobalAttributes() {
    return BLOCK_NODE_TYPES.map((type) => ({
      types: [type],
      attributes: {
        blockId: {
          default: null as string | null,
          parseHTML: (element: HTMLElement) => element.getAttribute("data-block-id"),
          renderHTML: (attributes: { blockId?: string | null }) =>
            attributes.blockId ? { "data-block-id": attributes.blockId } : {},
        },
      },
    }));
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("clioBlockIds"),
        appendTransaction: (transactions, _oldState, newState) => {
          if (!transactions.some((transaction) => transaction.docChanged)) return null;
          return withMissingIds(newState);
        },
      }),
    ];
  },

  onCreate() {
    // 初次载入不是一次 transaction，手动补一轮，保证打开就有 ID。
    const tr = withMissingIds(this.editor.state);
    if (tr) this.editor.view.dispatch(tr);
  },
});
