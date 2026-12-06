/**
 * 脑图布局：把作品结构（卷 → 章 → 段落块）排成横向树。
 *
 * 纯函数，不碰 DOM，也不发起请求；画布组件只负责画和拖。
 * 段落块来自 chapter_blocks 投影，所以脑图看到的就是正文的真实切分。
 */

export interface MindBlockLite {
  id: string
  ordinal: number
  type: string
  preview: string
}

export interface MindNode {
  id: string
  kind: "root" | "volume" | "chapter" | "block"
  label: string
  sublabel: string
  depth: number
  x: number
  y: number
  w: number
  h: number
  parentId: string | null
  volumeId?: string
  chapterId?: string
  blockId?: string
}

export interface MindLink {
  id: string
  from: string
  to: string
}

export interface MindVolumeInput {
  id: string
  title: string
  orderIndex: number
  chapters: { id: string; title: string; orderIndex: number; wordCount: number }[]
}

export interface MindLayoutInput {
  novelId: string
  title: string
  volumes: MindVolumeInput[]
  looseChapters: { id: string; title: string; orderIndex: number; wordCount: number }[]
  /** 已展开章节的段落块；没有条目视为未加载 → 章节按叶子处理 */
  blocks: Record<string, MindBlockLite[]>
  /** 展开的章节 id；未展开的章节不显示段落 */
  expanded: ReadonlySet<string>
}

export interface MindLayoutResult {
  nodes: MindNode[]
  links: MindLink[]
  width: number
  height: number
}

/** 每一层的节点宽度与横向间距 */
const DEPTH_WIDTH = [200, 200, 240, 280]
const GAP_X = 88
const NODE_H = 46
const ROW_H = 74
const MAX_PREVIEW = 16

interface Draft {
  node: MindNode
  children: Draft[]
}

function truncate(text: string, max: number): string {
  const value = text.replace(/\s+/g, " ").trim()
  return value.length > max ? `${value.slice(0, max)}…` : value
}

export function layoutMindMap(input: MindLayoutInput): MindLayoutResult {
  const root: Draft = {
    node: {
      id: `root:${input.novelId}`,
      kind: "root",
      label: input.title || "未命名",
      sublabel: "",
      depth: 0,
      x: 0,
      y: 0,
      w: DEPTH_WIDTH[0],
      h: NODE_H,
      parentId: null,
    },
    children: [],
  }

  const volumes = [...input.volumes].sort((a, b) => a.orderIndex - b.orderIndex)
  const loose = [...input.looseChapters].sort((a, b) => a.orderIndex - b.orderIndex)
  const groups = volumes.map((volume) => ({ volume, loose: false }))
  if (loose.length) {
    groups.push({
      volume: { id: `loose:${input.novelId}`, title: "", orderIndex: Number.MAX_SAFE_INTEGER, chapters: loose },
      loose: true,
    })
  }

  for (const { volume, loose: isLoose } of groups) {
    const volumeNode: Draft = {
      node: {
        id: `vol:${volume.id}`,
        kind: "volume",
        label: isLoose ? "" : truncate(volume.title || "未命名卷", 9),
        sublabel: "",
        depth: 1,
        x: 0,
        y: 0,
        w: DEPTH_WIDTH[1],
        h: NODE_H,
        parentId: root.node.id,
        volumeId: isLoose ? undefined : volume.id,
      },
      children: [],
    }
    const chapters = [...volume.chapters].sort((a, b) => a.orderIndex - b.orderIndex)
    for (const chapter of chapters) {
      const chapterNode: Draft = {
        node: {
          id: `chap:${chapter.id}`,
          kind: "chapter",
          label: truncate(chapter.title || "未命名章", 14),
          sublabel: `${chapter.wordCount} 字`,
          depth: 2,
          x: 0,
          y: 0,
          w: DEPTH_WIDTH[2],
          h: NODE_H,
          parentId: volumeNode.node.id,
          volumeId: isLoose ? undefined : volume.id,
          chapterId: chapter.id,
        },
        children: [],
      }
      const blocks = input.expanded.has(chapter.id) ? input.blocks[chapter.id] : undefined
      for (const block of blocks ?? []) {
        chapterNode.children.push({
          node: {
            id: `block:${chapter.id}:${block.id}`,
            kind: "block",
            label: truncate(block.preview || "空段落", MAX_PREVIEW),
            sublabel: `#${block.ordinal + 1} · ${block.type}`,
            depth: 3,
            x: 0,
            y: 0,
            w: DEPTH_WIDTH[3],
            h: NODE_H,
            parentId: chapterNode.node.id,
            volumeId: isLoose ? undefined : volume.id,
            chapterId: chapter.id,
            blockId: block.id,
          },
          children: [],
        })
      }
      volumeNode.children.push(chapterNode)
    }
    root.children.push(volumeNode)
  }

  const depthX: number[] = []
  let offset = 0
  for (let depth = 0; depth < DEPTH_WIDTH.length; depth += 1) {
    depthX.push(offset)
    offset += DEPTH_WIDTH[depth] + GAP_X
  }

  let leaf = 0
  let maxDepth = 0
  const nodes: MindNode[] = []
  const links: MindLink[] = []

  const place = (draft: Draft): void => {
    const { node } = draft
    node.x = depthX[Math.min(node.depth, depthX.length - 1)]
    maxDepth = Math.max(maxDepth, node.depth)
    if (!draft.children.length) {
      node.y = leaf * ROW_H
      leaf += 1
    } else {
      for (const child of draft.children) place(child)
      const first = draft.children[0].node
      const last = draft.children[draft.children.length - 1].node
      node.y = (first.y + last.y) / 2
    }
    nodes.push(node)
    for (const child of draft.children) {
      links.push({ id: `${node.id}->${child.node.id}`, from: node.id, to: child.node.id })
    }
  }
  place(root)

  return {
    nodes,
    links,
    width: depthX[Math.min(maxDepth, depthX.length - 1)] + DEPTH_WIDTH[Math.min(maxDepth, DEPTH_WIDTH.length - 1)] + 40,
    height: Math.max(leaf, 1) * ROW_H + 40,
  }
}
