import { db } from '../lib/db'
import { parseWordCsv } from '../lib/csv'
import type { Word } from '../lib/types'
import { hashFile } from './audio'
import type { Library } from './analyse'
import { TOPICS } from './topics'
import type { Issue, Item, Status } from './types'

export const STATUS_LABEL: Record<Status, string> = {
  new: '新的', fill: '补全', changed: '有变化', same: '已存在', dup: '重复', invalid: '有错误',
}

export function StatusBadge({ status }: { status: Status }) {
  return <span className={`badge st-${status}`}>{STATUS_LABEL[status]}</span>
}

export function IssueList({ issues }: { issues: Issue[] }) {
  if (!issues.length) return null
  return (
    <ul className="issues">
      {issues.map((i, n) => <li key={n} className={`lv-${i.level}`}>{i.level === 'error' ? '✗ ' : i.level === 'warn' ? '! ' : '· '}{i.msg}</li>)}
    </ul>
  )
}

export function WeekSelect({ value, onChange, allowNone, noneLabel, label, disabled }: {
  value: number; onChange: (w: number) => void; allowNone?: boolean; noneLabel?: string; label: string; disabled?: boolean
}) {
  return (
    <select className="field mini" value={value} aria-label={label} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))}>
      {allowNone && <option value={0}>{noneLabel ?? '不选用'}</option>}
      {TOPICS.map((t) => <option key={t.week} value={t.week}>第 {t.week} 周</option>)}
    </select>
  )
}

export const isTodo = (i: Item) => i.status === 'invalid' || i.status === 'changed' || (i.include && i.issues.some((x) => x.level === 'warn'))

export const FIELD_ZH: Record<string, string> = {
  pos: '词性', meaningZh: '释义', exampleEn: '例句', topic: '主题', week: '周次', needSpelling: '拼写',
}

let lexicon: Promise<Map<string, Word>> | undefined
/** 内置 12 周词表，用来给只有英文的单词补释义和归类（已被离线缓存） */
export function loadLexicon(): Promise<Map<string, Word>> {
  lexicon ??= fetch('pet-words.csv')
    .then((r) => (r.ok ? r.text() : ''))
    .then((t) => new Map(parseWordCsv(t).words.map((w) => [w.word.toLowerCase(), w])))
    .catch(() => new Map())
  return lexicon
}

/** 读出现有内容用于比对；老版本上传的音频没有指纹，顺便补上 */
export async function loadLibrary(): Promise<Library> {
  const [words, prompts, audios] = await Promise.all([db.words.toArray(), db.prompts.toArray(), db.audios.toArray()])
  for (const a of audios) {
    if (!a.hash) { a.hash = await hashFile(a.blob); await db.audios.update(a.id!, { hash: a.hash }) }
  }
  return { words, prompts, audioHashes: new Set(audios.map((a) => a.hash!)) }
}

export function downloadText(name: string, text: string) {
  // 带 BOM，Excel 打开 UTF-8 中文不乱码
  const blob = new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export const WORD_TEMPLATE = `word,pos,meaning_zh,example_en,topic,week,need_spelling
abroad,adv,在国外,My cousin studies abroad.,travel & transport,4,0
recipe,n,食谱,This is my grandma's recipe for soup.,food & shopping,2,0
`

export const PROMPT_TEMPLATE = `type,part,prompt,zh,target,week,topic
writing,email,"Write an email to your friend Sam about your weekend.",给 Sam 写邮件说说周末,100,,
speaking,Part 2,"Describe a photo of a busy market for one minute.",看图说 1 分钟,,,
`

export const fmtDuration = (s?: number) => (s === undefined ? '' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`)
export const fmtMB = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`
