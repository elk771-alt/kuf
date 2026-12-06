import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/**
 * 伴写的「幽灵字」：在光标处显示一段浅灰的续写，正文文档不变。
 * Tab 接受（写入正文），Esc 忽略，继续打字或移动光标也会自动消失。
 */

export interface GhostState {
  text: string;
  pos: number;
}

const ghostKey = new PluginKey<GhostState | null>("clioGhostText");

type GhostMeta =
  | { type: "set"; text: string; pos: number }
  | { type: "clear" };

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    clioGhost: {
      /** 在光标处贴出一段幽灵续写 */
      showGhost: (text: string) => ReturnType;
      /** 移除幽灵续写 */
      clearGhost: () => ReturnType;
      /** 接受幽灵续写（写入正文） */
      acceptGhost: () => ReturnType;
    };
  }
}

export const GhostText = Extension.create({
  name: "clioGhostText",

  addCommands() {
    return {
      showGhost: (text: string) => ({ state, dispatch }) => {
        if (!text.trim()) return false;
        dispatch(state.tr.setMeta(ghostKey, { type: "set", text, pos: state.selection.from } satisfies GhostMeta));
        return true;
      },
      clearGhost: () => ({ state, dispatch }) => {
        if (!ghostKey.getState(state)) return false;
        dispatch(state.tr.setMeta(ghostKey, { type: "clear" } satisfies GhostMeta));
        return true;
      },
      acceptGhost: () => ({ state, dispatch }) => {
        const ghost = ghostKey.getState(state);
        if (!ghost) return false;
        const tr = state.tr.insertText(ghost.text, ghost.pos);
        tr.setMeta(ghostKey, { type: "clear" } satisfies GhostMeta);
        dispatch(tr.scrollIntoView());
        return true;
      },
    };
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => this.editor.commands.acceptGhost(),
      Escape: () => this.editor.commands.clearGhost(),
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<GhostState | null>({
        key: ghostKey,
        state: {
          init: () => null,
          apply(tr, value) {
            const meta = tr.getMeta(ghostKey) as GhostMeta | undefined;
            if (meta) return meta.type === "set" ? { text: meta.text, pos: meta.pos } : null;
            // 只有继续打字才清除；单纯移动光标/点击不打断建议（Esc 可手动关闭）
            if (tr.docChanged) return null;
            return value;
          },
        },
        props: {
          decorations(state) {
            const ghost = ghostKey.getState(state);
            if (!ghost) return null;
            const pos = Math.min(ghost.pos, state.doc.content.size);
            return DecorationSet.create(state.doc, [
              Decoration.widget(
                pos,
                () => {
                  const span = document.createElement("span");
                  span.className = "clio-ghost-text";
                  span.setAttribute("aria-label", "AI 续写建议");
                  span.textContent = ghost.text;
                  return span;
                },
                { side: 1 },
              ),
            ]);
          },
        },
      }),
    ];
  },
});

/** 当前是否已经贴着一段没被接受的续写（轮询判断用）。 */
export function currentGhost(editor: Editor): GhostState | null {
  return ghostKey.getState(editor.state) ?? null;
}
