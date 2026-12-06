/**
 * 脑图：把大纲拆成可拖拽、可连线的节点，再从节点长回正文。
 * 每部作品一张图，节点用 parentId 表示层级，edges 表示跨支线的关系。
 */

export interface MindMapNode {
  id: string
  mapId: string
  parentId: string | null
  title: string
  note: string
  /** idea | chapter | character | setting；默认 idea */
  kind: string
  chapterId: string | null
  x: number
  y: number
  createdAt: string
  updatedAt: string
}

export interface MindMapEdge {
  id: string
  mapId: string
  fromNode: string
  toNode: string
  label: string
  createdAt: string
}

export interface MindMap {
  id: string
  novelId: string
  title: string
  nodes: MindMapNode[]
  edges: MindMapEdge[]
}

export interface MindMapNodeInput {
  parentId?: string | null
  title?: string
  note?: string
  kind?: string
  chapterId?: string | null
  x?: number
  y?: number
}

/** 大纲文本解析出的一行，depth 从 0 开始 */
export interface MindOutlineItem {
  title: string
  depth: number
  note?: string
  kind?: string
  chapterId?: string | null
}

/** 脑图节点标题上限（避免撑破画布） */
export const MAX_MIND_NODE_TITLE = 120
