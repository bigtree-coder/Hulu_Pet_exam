import type { Word } from '../lib/types'

/** error：不能导入；warn：能导入但要留意；info：已自动处理，告知一下 */
export type Level = 'error' | 'warn' | 'info'
export interface Issue { level: Level; msg: string }

export type Kind = 'words' | 'prompts' | 'audio'

/** 和已有内容比对后的状态 */
export type Status =
  | 'new'      // 新内容
  | 'fill'     // 已有，只补全了空着的字段
  | 'changed'  // 已有，内容不一样，需要选保留还是替换
  | 'same'     // 已有且一样，跳过
  | 'dup'      // 同一批里重复，跳过
  | 'invalid'  // 有错误，不能导入

export type WordField = 'word' | 'pos' | 'meaningZh' | 'exampleEn' | 'topic' | 'week' | 'needSpelling'
export type WordRaw = Partial<Record<WordField, string>>

export interface WordItem {
  kind: 'words'
  key: string
  source: string
  line: number
  raw: WordRaw
  data: Word
  issues: Issue[]
  status: Status
  existingId?: number
  /** 有变化的字段：已有值 → 新值 */
  diff?: { field: keyof Word; from: string; to: string }[]
  /** status = changed 时：keep 只补全空字段，replace 用新内容覆盖 */
  choice?: 'keep' | 'replace'
  include: boolean
  /** 家长手动勾选 / 取消过 */
  userInclude?: boolean
  /** 家长在检查页里改过内容 */
  edited?: boolean
}

export type PromptKind = 'writing' | 'speaking'

export interface Prompt {
  id?: number
  kind: PromptKind
  /** 写作：email / article / story；口语：Part 1–4 */
  part: string
  prompt: string
  zh: string
  target?: number
  topic: string
  /** 选用到第几周；0 = 只存在题库里 */
  week: number
  addedAt: number
  batchId?: number
}

export type PromptField = 'kind' | 'part' | 'prompt' | 'zh' | 'target' | 'week' | 'topic'
export type PromptRaw = Partial<Record<PromptField, string>>

export interface PromptItem {
  kind: 'prompts'
  key: string
  source: string
  line: number
  raw: PromptRaw
  data: Prompt
  issues: Issue[]
  status: Status
  include: boolean
}

export interface AudioMeta {
  title: string
  test?: number
  part?: number
  track?: number
}

export interface AudioItem {
  kind: 'audio'
  key: string
  source: string
  file: File
  meta: AudioMeta
  week: number
  hash: string
  duration?: number
  issues: Issue[]
  status: Status
  include: boolean
}

export type Item = WordItem | PromptItem | AudioItem

export interface FileReport {
  name: string
  kind: Kind | 'unsupported'
  notes: Issue[]
  count: number
}

export interface Change {
  table: 'words' | 'audios' | 'prompts'
  id: number
  /** 修改前的整行；没有表示这次新加的 */
  before?: unknown
}

export interface Batch {
  id?: number
  at: number
  files: string[]
  counts: { words: number; wordsUpdated: number; prompts: number; audios: number }
  changes: Change[]
  undoneAt?: number
}
