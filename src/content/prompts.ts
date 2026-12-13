import { classifyTopic } from './topics'
import { hasCjk, looksGarbled, mapHeader, pick } from './text'
import { parseWeek } from './words'
import type { Issue, Prompt, PromptField, PromptItem, PromptKind, PromptRaw } from './types'

export const PROMPT_ALIASES: Record<PromptField, string[]> = {
  kind: ['kind', 'type', 'skill', 'paper', '类型', '技能', '科目'],
  part: ['part', 'task', 'tasktype', 'format', '题型', '部分'],
  prompt: ['prompt', 'question', 'prompten', 'task text', 'tasktext', '题目', '题干', '题目英文', '内容'],
  zh: ['zh', 'chinese', 'hint', 'note', '中文', '中文说明', '说明', '提示'],
  target: ['target', 'words', 'wordcount', 'length', '词数', '字数', '目标词数'],
  week: ['week', 'wk', '周', '周次', '第几周'],
  topic: ['topic', 'theme', '主题', '话题'],
}

/** 表头里有「题目」列就当作题目表 */
export function isPromptHeader(row: string[]): boolean {
  const map = mapHeader(row, PROMPT_ALIASES)
  return !!map && map.prompt !== undefined
}

export function readPromptRows(rows: string[][]): { line: number; raw: PromptRaw }[] {
  const map = mapHeader(rows[0] ?? [], PROMPT_ALIASES)
  if (!map) return []
  return rows.slice(1).map((r, i) => ({ line: i + 2, raw: pick(r, map) }))
}

const WRITING = ['writing', 'write', 'w', '写作', '作文', '写']
const SPEAKING = ['speaking', 'speak', 's', 'oral', '口语', '说']
const WRITING_PART: Record<string, string> = {
  email: 'email', 'e-mail': 'email', letter: 'email', 邮件: 'email', 信: 'email', part1: 'email',
  article: 'article', 文章: 'article',
  story: 'story', 故事: 'story',
}

function writingPart(s: string, prompt: string): string | undefined {
  const k = s.normalize('NFKC').toLowerCase().replace(/\s/g, '')
  if (WRITING_PART[k]) return WRITING_PART[k]
  if (!k) {
    if (/\bstory\b|\bbegins?\b|\bbeginning\b/i.test(prompt)) return 'story'
    if (/\barticle\b/i.test(prompt)) return 'article'
    if (/\be-?mail\b|\bwrite to\b|\bletter\b/i.test(prompt)) return 'email'
  }
  return undefined
}

function speakingPart(s: string): string | undefined {
  const m = /([1-4一二三四])/.exec(s.normalize('NFKC'))
  if (!m) return undefined
  const n = '一二三四'.includes(m[1]) ? '一二三四'.indexOf(m[1]) + 1 : Number(m[1])
  return `Part ${n}`
}

export const promptKey = (kind: PromptKind, text: string) => `${kind}:${text.toLowerCase().replace(/[^a-z0-9㐀-鿿]/g, '')}`

/** 校验并整理一道写作 / 口语题目 */
export function validatePrompt(raw: PromptRaw): { data: Prompt; issues: Issue[] } {
  const issues: Issue[] = []
  const add = (level: Issue['level'], msg: string) => issues.push({ level, msg })
  const prompt = (raw.prompt ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()
  const kindText = (raw.kind ?? '').normalize('NFKC').trim().toLowerCase()
  const partText = (raw.part ?? '').trim()

  let kind: PromptKind | undefined = WRITING.includes(kindText) ? 'writing' : SPEAKING.includes(kindText) ? 'speaking' : undefined
  if (!kind && kindText) {
    if (writingPart(kindText, '')) kind = 'writing'
    else if (/part\s*[1-4]/.test(kindText)) kind = 'speaking'
  }
  if (!kind) {
    if (writingPart(partText, '')) { kind = 'writing'; add('info', '按题型判断为写作题') }
    else if (/part\s*[1-4]|第.部分/i.test(partText)) { kind = 'speaking'; add('info', '按题型判断为口语题') }
    else if (/\bwrite\b/i.test(prompt)) { kind = 'writing'; add('info', '题目里有 write，判断为写作题') }
  }
  if (!kind) add('error', kindText ? `类型「${raw.kind}」认不出，填 writing 或 speaking` : '缺少类型：填 writing（写作）或 speaking（口语）')

  let part = ''
  if (kind === 'writing') {
    part = writingPart(partText || kindText, prompt) ?? ''
    if (!part) add(partText ? 'warn' : 'info', partText ? `写作题型「${partText}」认不出（email / article / story）` : '没填写作题型')
  } else if (kind === 'speaking') {
    part = speakingPart(partText) ?? partText
    if (!speakingPart(partText)) add('warn', partText ? `口语题型「${partText}」认不出（Part 1–4）` : '没填口语是哪个 Part')
  }

  if (!prompt) add('error', '缺少题目内容')
  else if (prompt.length < 15) add('warn', '题目很短，确认是完整的题目')
  else if (prompt.length > 800) add('warn', '题目很长，孩子读起来吃力')
  if (prompt && hasCjk(prompt) && !/[A-Za-z]{3}/.test(prompt)) add('warn', '题目只有中文，孩子界面以英文为主')

  let target: number | undefined
  if (kind === 'writing') {
    const m = /(\d{1,3})/.exec((raw.target ?? '').normalize('NFKC'))
    const t = m ? Number(m[1]) : undefined
    if (t === undefined) { target = 100; if ((raw.target ?? '').trim()) add('warn', `词数「${raw.target}」认不出，按 100 词`) }
    else if (t < 20 || t > 200) { target = Math.min(200, Math.max(20, t)); add('warn', `词数 ${t} 不常见，按 ${target} 词`) }
    else target = t
  }

  let week = 0
  const weekText = (raw.week ?? '').trim()
  if (weekText) {
    const w = parseWeek(weekText)
    if (w && w >= 1 && w <= 12) week = w
    else add('warn', `周次「${weekText}」不在 1–12，先只存进题库`)
  }

  const topicMatch = classifyTopic(raw.topic ?? '') ?? classifyTopic(prompt)
  const topic = topicMatch?.name ?? (raw.topic ?? '').trim()

  if (Object.values(raw).some((v) => v && looksGarbled(v))) add('warn', '内容里像有乱码，检查文件的编码')

  return {
    data: { kind: kind ?? 'writing', part, prompt, zh: (raw.zh ?? '').trim(), target, topic, week, addedAt: Date.now() },
    issues,
  }
}

/** 一批题目：校验、批内去重、与题库比对、同一周同一类只能选用一道 */
export function analysePrompts(rows: { source: string; line: number; raw: PromptRaw }[], existing: Prompt[]): PromptItem[] {
  const have = new Set(existing.map((p) => promptKey(p.kind, p.prompt)))
  const seen = new Map<string, PromptItem>()
  const weekTaken = new Map<string, PromptItem>()
  const items: PromptItem[] = rows.map(({ source, line, raw }, i) => {
    const { data, issues } = validatePrompt(raw)
    const item: PromptItem = { kind: 'prompts', key: `p${i}`, source, line, raw, data, issues, status: 'new', include: true }
    if (issues.some((x) => x.level === 'error')) return { ...item, status: 'invalid', include: false }
    const k = promptKey(data.kind, data.prompt)
    if (have.has(k)) return { ...item, status: 'same', include: false, issues: [...issues, { level: 'info', msg: '题库里已经有这道题' }] }
    const first = seen.get(k)
    if (first) return { ...item, status: 'dup', include: false, issues: [...issues, { level: 'info', msg: `和「${first.source}」第 ${first.line} 行重复` }] }
    seen.set(k, item)
    return item
  })
  // 同一批里同一周同一类有多道：选用最后一道，其余只存进题库
  for (const it of items) {
    if (!it.include || !it.data.week) continue
    const wk = `${it.data.kind}:${it.data.week}`
    const prev = weekTaken.get(wk)
    if (prev) {
      prev.issues.push({ level: 'warn', msg: `第 ${prev.data.week} 周还有另一道${prev.data.kind === 'writing' ? '写作' : '口语'}题，这道只存进题库，不选用` })
      prev.data = { ...prev.data, week: 0 }
    }
    weekTaken.set(wk, it)
  }
  for (const it of weekTaken.values()) {
    if (existing.some((p) => p.kind === it.data.kind && p.week === it.data.week)) {
      it.issues.push({ level: 'info', msg: `会替换第 ${it.data.week} 周现在选用的${it.data.kind === 'writing' ? '写作' : '口语'}题（原题留在题库）` })
    }
  }
  return items
}
