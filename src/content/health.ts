import { WEEKS } from '../lib/plan'
import { makeCloze } from '../lib/quiz'
import type { ListeningAudio, Word } from '../lib/types'
import { classifyTopic, TOPICS } from './topics'
import type { Prompt } from './types'

export interface WeekCoverage {
  week: number
  words: number
  /** 这一周大约会学多少新词：周一到周四每天的新词量（周五默认最小任务日不学新词） */
  needed: number
  audios: number
  writing: 'custom' | 'default' | 'none'
  speaking: 'custom' | 'default'
}

export function coverage(words: Word[], audios: ListeningAudio[], prompts: Prompt[], newPerDay: number): WeekCoverage[] {
  return WEEKS.map((wp, i) => {
    const week = i + 1
    const perDay = week >= 9 ? Math.min(newPerDay, 5) : newPerDay
    return {
      week,
      words: words.filter((w) => w.week === week).length,
      needed: perDay * 4,
      audios: audios.filter((a) => a.week === week).length,
      writing: prompts.some((p) => p.kind === 'writing' && p.week === week) ? 'custom' : wp.writing ? 'default' : 'none',
      speaking: prompts.some((p) => p.kind === 'speaking' && p.week === week) ? 'custom' : 'default',
    }
  })
}

export interface LibraryIssues {
  noExample: Word[]
  noCloze: Word[]
  /** 主题能归到标准主题但写法不统一 */
  messyTopic: Word[]
  /** 主题不在 12 周计划里 */
  otherTopic: Word[]
  /** 好几个词中文释义一样：听音选义时容易分不清 */
  sameMeaning: [string, Word[]][]
}

export function libraryIssues(words: Word[]): LibraryIssues {
  const canonical = new Set(TOPICS.map((t) => t.name))
  const byMeaning = new Map<string, Word[]>()
  for (const w of words) byMeaning.set(w.meaningZh, [...(byMeaning.get(w.meaningZh) ?? []), w])
  return {
    noExample: words.filter((w) => !w.exampleEn),
    noCloze: words.filter((w) => w.exampleEn && makeCloze(w.exampleEn, w.word) === null),
    messyTopic: words.filter((w) => !canonical.has(w.topic) && classifyTopic(w.topic)),
    otherTopic: words.filter((w) => !canonical.has(w.topic) && !classifyTopic(w.topic)),
    sameMeaning: [...byMeaning.entries()].filter(([, ws]) => ws.length > 1),
  }
}
