import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { useSettings } from '../hooks'
import { db } from '../lib/db'
import type { Word } from '../lib/types'
import { normalizeTopics } from './apply'
import { coverage, libraryIssues } from './health'
import { classifyTopic, TOPICS } from './topics'

export default function HealthPanel() {
  const settings = useSettings()
  const data = useLiveQuery(async () => ({
    words: await db.words.toArray(), audios: await db.audios.toArray(), prompts: await db.prompts.toArray(),
  }), [])
  const [msg, setMsg] = useState('')
  if (!settings || !data) return null
  const cov = coverage(data.words, data.audios, data.prompts, settings.newPerDay)
  const iss = libraryIssues(data.words)
  const short = cov.filter((c) => c.words < c.needed)
  const total = cov.reduce((s, c) => s + c.needed, 0)

  return (
    <div className="stack">
      <div className="card stack">
        <h2>每周内容够不够用</h2>
        <p className="note">
          按每天 {settings.newPerDay} 个新词（第 9 周起最多 5 个）、每周 4 个上学日估算，12 周大约要 {total} 个新词，词库现有 {data.words.length} 个。
          前面周的词没学完会自动顺延到后面。
        </p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>周</th><th>主题</th><th>单词</th><th>听力音频</th><th>写作题</th><th>口语题</th></tr></thead>
            <tbody>
              {cov.map((c) => (
                <tr key={c.week}>
                  <td>{c.week}</td>
                  <td className="note">{TOPICS[c.week - 1].zh}</td>
                  <td><span className={c.words < c.needed ? 'lv-warn' : ''}>{c.words}</span> <span className="note">/ 约 {c.needed}</span></td>
                  <td>{c.audios || <span className="note">—</span>}</td>
                  <td>{c.writing === 'custom' ? '自选' : c.writing === 'default' ? <span className="note">计划自带</span> : <span className="note">本周不写</span>}</td>
                  <td>{c.speaking === 'custom' ? '自选' : <span className="note">计划自带</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {short.length > 0
          ? <p className="lv-warn">第 {short.map((c) => c.week).join('、')} 周的新词少于计划用量，可以补一些，或在内容库里把别的周多出来的词挪过去。</p>
          : <p>每周的新词都够用。</p>}
      </div>

      <div className="card stack">
        <h2>词库检查</h2>
        <Problem title="没有例句" hint="这些词不会出例句填空题，其他题型照常。" words={iss.noExample} />
        <Problem title="例句里没有这个词" hint="可能例句写错了词，或者用的是不规则变形（如 went / go）。" words={iss.noCloze} />
        <Problem title="主题写法不统一" hint="能归到 12 个标准主题，统一后筛选和统计更清楚。" words={iss.messyTopic}
          action={iss.messyTopic.length > 0 && (
            <button className="btn" onClick={async () => { const n = await normalizeTopics(classifyTopic); setMsg(`已统一 ${n} 个词的主题名称。`) }}>一键统一主题名称</button>
          )} />
        <Problem title="不在 12 周计划里的主题" hint="不影响使用；想归类可以在内容库里批量改主题。" words={iss.otherTopic} />
        <div className="problem">
          <div className="row spread"><b>中文释义相同的词</b><span className="note">{iss.sameMeaning.length} 组</span></div>
          <p className="note">做「听音选义」时，这些词的选项会互相避开，不会出现两个一样的中文。</p>
          {iss.sameMeaning.length > 0 && (
            <details><summary>查看</summary><p>{iss.sameMeaning.map(([m, ws]) => `${m}：${ws.map((w) => w.word).join(' / ')}`).join('；')}</p></details>
          )}
        </div>
        {msg && <p className="lv-ok">{msg}</p>}
      </div>
    </div>
  )
}

function Problem({ title, hint, words, action }: { title: string; hint: string; words: Word[]; action?: React.ReactNode }) {
  return (
    <div className="problem">
      <div className="row spread"><b>{title}</b><span className={words.length ? 'lv-warn' : 'note'}>{words.length} 个</span></div>
      <p className="note">{hint}</p>
      {words.length > 0 && (
        <details>
          <summary>查看</summary>
          <p>{words.slice(0, 200).map((w) => `${w.word}（第 ${w.week} 周${w.topic ? ` · ${w.topic}` : ''}）`).join('、')}{words.length > 200 && ' …'}</p>
        </details>
      )}
      {action}
    </div>
  )
}
