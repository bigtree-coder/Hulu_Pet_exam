import { analyseAudio, type Probe } from './audio'
import { analysePrompts, isPromptHeader, readPromptRows } from './prompts'
import { classifyFile, decodeText, parseTable } from './text'
import type { FileReport, Item, Prompt, PromptRaw, WordRaw } from './types'
import { analyseWords, readWordRows, type WordContext } from './words'
import type { Word } from '../lib/types'

export interface Source { name: string; file?: File; text?: string }

export interface Library {
  words: Word[]
  prompts: Prompt[]
  audioHashes: Set<string>
}

export interface Analysis { files: FileReport[]; items: Item[] }

const DELIM: Record<string, string> = { '\t': 'Tab', ',': '逗号', ';': '分号', '，': '中文逗号' }

/**
 * 一批上传（文件或粘贴的文本）→ 识别每个文件是什么、逐条校验、与已有内容比对。
 * 不写数据库。
 */
export async function analyse(sources: Source[], lib: Library, ctx: WordContext & { probe: Probe }): Promise<Analysis> {
  const files: FileReport[] = []
  const wordRows: { source: string; line: number; raw: WordRaw }[] = []
  const promptRows: { source: string; line: number; raw: PromptRaw }[] = []
  const audioFiles: File[] = []

  for (const src of sources) {
    const cls = src.text !== undefined ? 'table' : classifyFile(src.file!)
    if (cls === 'audio') { audioFiles.push(src.file!); continue }
    if (cls === 'excel') {
      files.push({ name: src.name, kind: 'unsupported', count: 0, notes: [{ level: 'error', msg: 'Excel 文件请先「另存为 CSV（UTF-8）」再上传；或者在 Excel 里全选复制，粘贴到下面的文本框' }] })
      continue
    }
    if (cls === 'other') {
      files.push({ name: src.name, kind: 'unsupported', count: 0, notes: [{ level: 'error', msg: '认不出这种文件。支持：CSV / TSV / TXT 表格，MP3 / M4A / WAV 等音频' }] })
      continue
    }
    const notes: FileReport['notes'] = []
    let text = src.text
    if (text === undefined) {
      const d = decodeText(new Uint8Array(await src.file!.arrayBuffer()))
      text = d.text
      if (d.encoding !== 'UTF-8') notes.push({ level: 'info', msg: `按 ${d.encoding} 编码读取` })
    }
    const { rows, delimiter } = parseTable(text)
    if (!rows.length) {
      files.push({ name: src.name, kind: 'unsupported', count: 0, notes: [{ level: 'error', msg: '是空的' }] })
      continue
    }
    if (delimiter !== ',') notes.push({ level: 'info', msg: `用${DELIM[delimiter]}分隔` })
    if (isPromptHeader(rows[0])) {
      const r = readPromptRows(rows)
      promptRows.push(...r.map((x) => ({ source: src.name, ...x })))
      files.push({ name: src.name, kind: 'prompts', count: r.length, notes: [{ level: 'info', msg: '按表头识别为写作 / 口语题目' }, ...notes] })
    } else {
      const { raws, header } = readWordRows(rows)
      wordRows.push(...raws.map((x) => ({ source: src.name, ...x })))
      notes.unshift({ level: 'info', msg: header ? '按表头识别为单词表' : '没有表头，按默认列顺序（word, pos, meaning_zh, example_en, topic, week, need_spelling）读取' })
      if (!header && rows[0].length < 3) notes.push({ level: 'warn', msg: '每行只有 1–2 列，缺的释义会尽量从内置词表补' })
      files.push({ name: src.name, kind: 'words', count: raws.length, notes })
    }
  }

  const items: Item[] = [
    ...analyseWords(wordRows, lib.words, ctx),
    ...analysePrompts(promptRows, lib.prompts),
    ...(await analyseAudio(audioFiles, { existingHashes: lib.audioHashes, defaultWeek: ctx.defaultWeek, probe: ctx.probe })),
  ]
  for (const f of audioFiles) {
    const n = items.filter((i) => i.kind === 'audio' && i.source === f.name).length
    files.push({ name: f.name, kind: 'audio', count: n, notes: [] })
  }
  return { files, items }
}

export function summarize(items: Item[]) {
  const s = { import: 0, invalid: 0, skipped: 0, changed: 0, warnings: 0 }
  for (const i of items) {
    if (i.status === 'invalid') s.invalid++
    else if (!i.include) s.skipped++
    else s.import++
    if (i.status === 'changed' && i.include) s.changed++
    if (i.include && i.issues.some((x) => x.level === 'warn')) s.warnings++
  }
  return s
}
