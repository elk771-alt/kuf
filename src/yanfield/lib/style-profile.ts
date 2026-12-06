/**
 * 文风档案：作者提供的写作样本 + 由 AI 析出的可复用写作守则。
 * 档案全局生效（跨作品），当前只有一份处于 active。
 */

export interface StyleProfile {
  id: string
  name: string
  sourceKind: "text" | "file"
  /** 来源文件名（粘贴文本为空） */
  sourceName: string
  sampleText: string
  traits: string[]
  /** 多行写作守则，逐条一行 */
  rules: string
  summary: string
  active: boolean
  createdAt: string
  updatedAt: string
}

export interface StyleAnalysis {
  summary: string
  traits: string[]
  rules: string
}

export interface StyleProfileInput {
  name: string
  sourceKind?: "text" | "file"
  sourceName?: string
  sampleText?: string
  traits?: string[]
  rules?: string
  summary?: string
  active?: boolean
}

/** 单份档案样本上限（API 校验） */
export const MAX_STYLE_SAMPLE_CHARS = 20000
/** 送去模型分析的样本文本上限（超出截断，控制成本） */
export const STYLE_ANALYZE_SAMPLE_LIMIT = 6000
