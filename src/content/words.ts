import { makeCloze } from '../lib/quiz'
import type { Word } from '../lib/types'
import { classifyTopic, topicOfWeek } from './topics'
import { hasCjk, looksGarbled, mapHeader, pick } from './text'
import type { Issue, WordField, WordItem, WordRaw } from './types'

export const WORD_ALIASES: Record<WordField, string[]> = {
  word: ['word', 'words', 'english', 'vocabulary', 'vocab', 'headword', '单词', '英文', '词汇', '词'],
  pos: ['pos', 'partofspeech', 'wordclass', '词性'],
  meaningZh: ['meaningzh', 'meaning', 'chinese', 'translation', 'definition', 'zh', '中文', '释义', '中文释义', '意思', '翻译', '词义'],
  exampleEn: ['exampleen', 'example', 'sentence', 'examplesentence', '例句', '英文例句'],
  topic: ['topic', 'theme', 'category', 'unit', '主题', '分类', '话题'],
  week: ['week', 'wk', '周', '周次', '第几周'],
  needSpelling: ['needspelling', 'spelling', 'spell', '拼写', '需要拼写'],
}

const DEFAULT_ORDER: WordField[] = ['word', 'pos', 'meaningZh', 'exampleEn', 'topic', 'week', 'needSpelling']

/** 表格行 → 原始字段。返回是否识别到表头 */
export function readWordRows(rows: string[][]): { raws: { line: number; raw: WordRaw }[]; header: boolean } {
  const map = rows.length ? mapHeader(rows[0], WORD_ALIASES) : null
  const body = map ? rows.slice(1) : rows
  const offset = map ? 2 : 1
  const order = map ?? Object.fromEntries(DEFAULT_ORDER.map((f, i) => [f, i]))
  return { raws: body.map((r, i) => ({ line: i + offset, raw: pick(r, order) })), header: !!map }
}

const POS: Record<string, string> = {
  n: 'n', noun: 'n', nouns: 'n', 名词: 'n', 名: 'n',
  v: 'v', verb: 'v', vt: 'v', vi: 'v', 动词: 'v', 动: 'v',
  adj: 'adj', adjective: 'adj', a: 'adj', 形容词: 'adj', 形: 'adj',
  adv: 'adv', adverb: 'adv', ad: 'adv', 副词: 'adv', 副: 'adv',
  prep: 'prep', preposition: 'prep', 介词: 'prep',
  conj: 'conj', conjunction: 'conj', 连词: 'conj',
  pron: 'pron', pronoun: 'pron', 代词: 'pron',
  det: 'det', determiner: 'det', 限定词: 'det',
  excl: 'excl', exclamation: 'excl', interj: 'excl', 感叹词: 'excl',
  phr: 'phr', phrase: 'phr', 短语: 'phr', phrv: 'phr v', phrasalverb: 'phr v', 短语动词: 'phr v',
  num: 'num', number: 'num', 数词: 'num', modal: 'modal', 情态动词: 'modal',
}

export function normalizePos(s: string): string | undefined {
  const k = s.normalize('NFKC').toLowerCase().replace(/[\s.]/g, '')
  if (!k) return ''
  return POS[k]
}

const YES = ['1', 'true', 'yes', 'y', '是', '要', '需要', '√', '✓']
const NO = ['0', 'false', 'no', 'n', '否', '不', '不要', '不需要', '']

export function parseSpelling(s: string): boolean | undefined {
  const k = s.normalize('NFKC').trim().toLowerCase()
  if (YES.includes(k)) return true
  if (NO.includes(k)) return false
  return undefined
}

/** 「3」「第3周」「W3」「week 3」→ 3 */
export function parseWeek(s: string): number | undefined {
  const m = /(\d{1,2})/.exec(s.normalize('NFKC'))
  return m ? Number(m[1]) : undefined
}

const WORD_RE = /^[A-Za-z][A-Za-z '\-.]*$/

export interface WordContext {
  /** 没有周次也认不出主题时放到哪一周（一般是当前周） */
  defaultWeek: number
  /** 内置词表，用来补全缺的释义、例句、词性和归类 */
  lexicon?: Map<string, Word>
}

/** 校验并整理一行单词。不改动 raw */
export function validateWord(raw: WordRaw, ctx: WordContext): { data: Word; issues: Issue[] } {
  const issues: Issue[] = []
  const info = (msg: string) => issues.push({ level: 'info', msg })
  const warn = (msg: string) => issues.push({ level: 'warn', msg })
  const error = (msg: string) => issues.push({ level: 'error', msg })

  let word = (raw.word ?? '').normalize('NFKC').replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim()
  let meaningZh = (raw.meaningZh ?? '').replace(/\s+/g, ' ').trim()
  const lex = ctx.lexicon?.get(word.toLowerCase())

  if (hasCjk(word) && meaningZh && !hasCjk(meaningZh) && /[A-Za-z]/.test(meaningZh)) {
    ;[word, meaningZh] = [meaningZh.normalize('NFKC').trim(), word]
    info('单词和释义好像填反了，已对调')
  }

  if (!word) error('缺少单词')
  else if (hasCjk(word)) error('单词栏里是中文')
  else if (!WORD_RE.test(word)) error(`单词「${word}」里有不认识的字符`)
  else if (word.length > 40) warn('单词很长，确认不是一整句话')

  const lex2 = lex ?? ctx.lexicon?.get(word.toLowerCase())
  if (!meaningZh) {
    if (lex2?.meaningZh) { meaningZh = lex2.meaningZh; info('从内置词表补上了中文释义') }
    else error('缺少中文释义')
  } else if (!hasCjk(meaningZh)) warn('释义里没有中文')

  let pos = normalizePos(raw.pos ?? '')
  if (pos === undefined) { pos = (raw.pos ?? '').trim(); warn(`词性「${pos}」认不出，按原样保留`) }
  if (!pos && lex2?.pos) pos = lex2.pos

  let exampleEn = (raw.exampleEn ?? '').normalize('NFKC').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim()
  if (!exampleEn && lex2?.exampleEn) { exampleEn = lex2.exampleEn; info('从内置词表补上了例句') }
  if (!exampleEn) warn('没有例句：这个词不会出例句填空题')
  else if (hasCjk(exampleEn)) warn('例句里有中文')
  else if (word && makeCloze(exampleEn, word) === null) warn('例句里没有出现这个词：不会出例句填空题')

  let needSpelling = parseSpelling(raw.needSpelling ?? '')
  if (needSpelling === undefined) { warn(`「需要拼写」填的是「${raw.needSpelling}」，按不需要处理`); needSpelling = false }

  // 主题与周次：标准化主题名，缺的那个用另一个推出来
  const topicText = (raw.topic ?? '').trim()
  const weekText = (raw.week ?? '').trim()
  let week = weekText ? parseWeek(weekText) : undefined
  if (weekText && !(week && week >= 1 && week <= 12)) { warn(`周次「${weekText}」不在 1–12`); week = undefined }
  const matched = classifyTopic(topicText)
  let topic: string
  if (matched) {
    topic = matched.name
    if (topicText.toLowerCase() !== matched.name) info(`主题「${topicText}」归到「${matched.name}」`)
    if (!week) { week = matched.week; info(`按主题放到第 ${week} 周`) }
  } else if (topicText) {
    topic = topicText
    if (!week) {
      if (lex2) { week = lex2.week; info(`按内置词表放到第 ${week} 周`) }
      else { week = ctx.defaultWeek; warn(`主题「${topicText}」不在 12 周计划里，也没填周次，暂放到第 ${week} 周`) }
    }
  } else if (week) {
    topic = topicOfWeek(week).name
  } else if (lex2) {
    topic = lex2.topic; week = lex2.week
    info(`按内置词表归到第 ${week} 周「${topic}」`)
  } else {
    week = ctx.defaultWeek
    topic = '未分类'
    warn(`没有主题和周次，暂放到第 ${week} 周`)
  }

  if (Object.values(raw).some((v) => v && looksGarbled(v))) warn('内容里像有乱码，检查文件的编码')

  return { data: { word, pos, meaningZh, exampleEn, topic, week: week!, needSpelling }, issues }
}

const FIELDS: (keyof Word)[] = ['pos', 'meaningZh', 'exampleEn', 'topic', 'week', 'needSpelling']
const show = (v: unknown) => (typeof v === 'boolean' ? (v ? '需要拼写' : '不需要拼写') : String(v ?? ''))
const empty = (v: unknown) => v === '' || v === undefined || v === null

/**
 * 和词库里同一个词比较：
 * same = 完全一样；fill = 只是把词库里空着的字段补上；changed = 有不一样的内容。
 */
export function diffWord(existing: Word, incoming: Word): { status: 'same' | 'fill' | 'changed'; diff: NonNullable<WordItem['diff']> } {
  const diff: NonNullable<WordItem['diff']> = []
  let conflict = false
  for (const f of FIELDS) {
    if (existing[f] === incoming[f]) continue
    if (empty(incoming[f])) continue
    if (f === 'needSpelling' && !incoming.needSpelling) continue // 没标拼写不算要取消拼写
    diff.push({ field: f, from: show(existing[f]), to: show(incoming[f]) })
    if (!empty(existing[f]) && f !== 'needSpelling') conflict = true
  }
  if (!diff.length) return { status: 'same', diff }
  return { status: conflict ? 'changed' : 'fill', diff }
}

/** 按选择得出要写进词库的内容 */
export function mergeWord(existing: Word, incoming: Word, choice: 'keep' | 'replace'): Partial<Word> {
  const patch: Partial<Word> = {}
  for (const f of FIELDS) {
    if (empty(incoming[f]) || existing[f] === incoming[f]) continue
    if (f === 'needSpelling') { if (incoming.needSpelling) patch.needSpelling = true; continue }
    if (choice === 'replace' || empty(existing[f])) (patch as Record<string, unknown>)[f] = incoming[f]
  }
  return patch
}

/** 一批单词：逐行校验、批内去重、与词库比对 */
export function analyseWords(
  rows: { source: string; line: number; raw: WordRaw }[],
  existing: Word[],
  ctx: WordContext,
): WordItem[] {
  const byWord = new Map(existing.map((w) => [w.word.toLowerCase(), w]))
  const seen = new Map<string, WordItem>()
  return rows.map(({ source, line, raw }, i) => evaluateWord({ kind: 'words', key: `w${i}`, source, line, raw }, byWord, seen, ctx))
}

/** 重新评估一行（家长在检查页里改了内容之后也用这个） */
export function evaluateWord(
  base: Pick<WordItem, 'kind' | 'key' | 'source' | 'line' | 'raw'> & Partial<WordItem>,
  byWord: Map<string, Word>,
  seen: Map<string, WordItem>,
  ctx: WordContext,
): WordItem {
  const { data, issues } = validateWord(base.raw, ctx)
  const include = base.userInclude ?? true
  const item: WordItem = { ...base, kind: 'words', data, issues, status: 'new', include, diff: undefined, existingId: undefined, choice: base.choice }
  if (issues.some((x) => x.level === 'error')) return { ...item, status: 'invalid', include: false }
  const k = data.word.toLowerCase()
  const first = seen.get(k)
  if (first && first.key !== item.key) {
    item.issues = [...issues, { level: 'info', msg: `和「${first.source}」第 ${first.line} 行重复，只用第一次出现的` }]
    return { ...item, status: 'dup', include: false }
  }
  seen.set(k, item)
  const old = byWord.get(k)
  if (!old) return item
  const { status, diff } = diffWord(old, data)
  return { ...item, status, diff, existingId: old.id, include: status !== 'same' && include, choice: item.choice ?? 'keep' }
}

/** 检查页里改了某一行之后，整批按原顺序重新校验、去重、比对（保留家长的勾选和保留/替换选择） */
export function reanalyseWords(items: WordItem[], existing: Word[], ctx: WordContext): WordItem[] {
  const byWord = new Map(existing.map((w) => [w.word.toLowerCase(), w]))
  const seen = new Map<string, WordItem>()
  return items.map((it) => evaluateWord(
    { kind: 'words', key: it.key, source: it.source, line: it.line, raw: it.raw, choice: it.choice, userInclude: it.userInclude, edited: it.edited },
    byWord, seen, ctx,
  ))
}
