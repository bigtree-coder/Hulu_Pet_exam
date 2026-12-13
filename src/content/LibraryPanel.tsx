import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useState } from 'react'
import { NativePlayer } from '../components/AudioPlayer'
import { useToday } from '../hooks'
import { db } from '../lib/db'
import { makeCloze } from '../lib/quiz'
import { deleteWords, setKnown, sortAudios } from '../lib/store'
import { assignPrompt } from './apply'
import { TOPICS } from './topics'
import { fmtDuration, fmtMB, WeekSelect } from './ui'

type Section = 'words' | 'audio' | 'prompts'

export default function LibraryPanel() {
  const [section, setSection] = useState<Section>('words')
  return (
    <div className="stack">
      <div className="tabs" role="tablist" aria-label="内容类型">
        {([['words', '单词'], ['audio', '听力音频'], ['prompts', '写作 / 口语题']] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={section === k} className={`tab ${section === k ? 'on' : ''}`} onClick={() => setSection(k)}>{label}</button>
        ))}
      </div>
      {section === 'words' && <WordLibrary />}
      {section === 'audio' && <AudioLibrary />}
      {section === 'prompts' && <PromptLibrary />}
    </div>
  )
}

type WordState = 'all' | 'new' | 'learning' | 'known' | 'spell' | 'problem'
const STATES: [WordState, string][] = [['all', '全部'], ['new', '未学'], ['learning', '学习中'], ['known', '已掌握'], ['spell', '需要拼写'], ['problem', '例句有问题']]

function WordLibrary() {
  const today = useToday()
  const words = useLiveQuery(() => db.words.toArray(), [])
  const cards = useLiveQuery(() => db.cards.toArray(), [])
  const [q, setQ] = useState('')
  const [week, setWeek] = useState(0)
  const [topic, setTopic] = useState('')
  const [state, setState] = useState<WordState>('all')
  const [sel, setSel] = useState<Set<number>>(new Set())
  const topics = useMemo(() => [...new Set((words ?? []).map((w) => w.topic))].sort(), [words])
  if (!words || !cards) return null
  const cardOf = new Map(cards.map((c) => [c.wordId, c]))
  const ql = q.trim().toLowerCase()
  const shown = words
    .filter((w) => !week || w.week === week)
    .filter((w) => !topic || w.topic === topic)
    .filter((w) => !ql || w.word.toLowerCase().includes(ql) || w.meaningZh.includes(q.trim()))
    .filter((w) => {
      const c = cardOf.get(w.id!)
      switch (state) {
        case 'new': return !c?.known && !c?.box
        case 'learning': return !c?.known && !!c?.box
        case 'known': return !!c?.known
        case 'spell': return w.needSpelling
        case 'problem': return !w.exampleEn || makeCloze(w.exampleEn, w.word) === null
        default: return true
      }
    })
    .sort((a, b) => a.week - b.week || a.word.localeCompare(b.word))
  const ids = [...sel].filter((id) => shown.some((w) => w.id === id))
  const all = shown.length > 0 && ids.length === shown.length
  const clear = () => setSel(new Set())
  const toggle = (id: number) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const modify = async (patch: Record<string, unknown>) => { await db.words.where('id').anyOf(ids).modify(patch); clear() }

  return (
    <div className="stack">
      <div className="card stack">
        <div className="row">
          <input className="field grow" style={{ width: 'auto' }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜单词或释义" aria-label="搜索单词" />
          <select className="field mini" value={week} onChange={(e) => setWeek(Number(e.target.value))} aria-label="按周次筛选">
            <option value={0}>全部周</option>
            {TOPICS.map((t) => <option key={t.week} value={t.week}>第 {t.week} 周</option>)}
          </select>
          <select className="field mini" value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="按主题筛选">
            <option value="">全部主题</option>
            {topics.map((t) => <option key={t}>{t}</option>)}
          </select>
        </div>
        <div className="tabs">
          {STATES.map(([k, label]) => <button key={k} className={`tab ${state === k ? 'on' : ''}`} aria-pressed={state === k} onClick={() => setState(k)}>{label}</button>)}
        </div>
      </div>

      <div className="card stack">
        <div className="row spread">
          <h2>单词 <span className="note">{shown.length} / {words.length}</span></h2>
          <span className="note">已选 {ids.length}</span>
        </div>
        <div className="row bulk">
          <WeekSelect label="批量改到第几周" value={0} allowNone noneLabel="改到第…周" disabled={!ids.length} onChange={(n) => n && modify({ week: n })} />
          <select className="field mini" value="" disabled={!ids.length} aria-label="批量改主题" onChange={(e) => e.target.value && modify({ topic: e.target.value })}>
            <option value="">改主题为…</option>
            {TOPICS.map((t) => <option key={t.week} value={t.name}>{t.name}</option>)}
          </select>
          <button className="btn" disabled={!ids.length} onClick={async () => { await setKnown(ids, true, today); clear() }}>标为已掌握</button>
          <button className="btn ghost" disabled={!ids.length} onClick={async () => { await setKnown(ids, false, today); clear() }}>取消已掌握</button>
          <button className="btn quiet" disabled={!ids.length} onClick={() => modify({ needSpelling: true })}>需要拼写</button>
          <button className="btn quiet" disabled={!ids.length} onClick={() => modify({ needSpelling: false })}>不需要拼写</button>
          <button className="btn quiet" disabled={!ids.length} onClick={async () => { if (confirm(`删除选中的 ${ids.length} 个词及其学习进度？`)) { await deleteWords(ids); clear() } }}>删除</button>
        </div>
        <p className="note">已掌握的词不再出现在每日练习里，只在一个月后抽查一次。</p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th><input type="checkbox" aria-label="全选" checked={all} onChange={() => setSel(all ? new Set() : new Set(shown.map((w) => w.id!)))} /></th>
                <th>单词</th><th>释义</th><th>主题</th><th>周</th><th>拼写</th><th>状态</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((w) => {
                const c = cardOf.get(w.id!)
                return (
                  <tr key={w.id}>
                    <td><input type="checkbox" aria-label={`选择 ${w.word}`} checked={sel.has(w.id!)} onChange={() => toggle(w.id!)} /></td>
                    <td><b>{w.word}</b> <span className="note">{w.pos}</span></td>
                    <td>{w.meaningZh}</td>
                    <td className="note">{w.topic}</td>
                    <td>{w.week}</td>
                    <td><input type="checkbox" aria-label={`${w.word} 需要拼写`} checked={w.needSpelling} onChange={(e) => db.words.update(w.id!, { needSpelling: e.target.checked })} /></td>
                    <td>{c?.known ? '已掌握' : c?.box ? `第 ${c.box} 级` : '未学'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {words.length === 0 && <p className="zh">词库是空的，去「上传」导入单词表。</p>}
      </div>
    </div>
  )
}

function AudioLibrary() {
  const audios = useLiveQuery(async () => sortAudios(await db.audios.toArray()), [])
  if (!audios) return null
  const weeks = [...new Set(audios.map((a) => a.week))]
  return (
    <div className="stack">
      <p className="note">孩子在这一周的听力任务卡和周六练习卡上会看到这些音频。音频只存在这台设备上，不进 JSON 备份。</p>
      {weeks.length === 0 && <p className="zh">还没有音频，去「上传」添加。没有音频的周，听力任务照常用纸质真题和 CD。</p>}
      {weeks.map((w) => (
        <div key={w} className="card stack">
          <h2>第 {w} 周 <span className="note">{TOPICS[w - 1].zh}</span></h2>
          {audios.filter((a) => a.week === w).map((a) => (
            <div key={a.id} className="item">
              <div className="grow stack-s">
                <div className="row-s">
                  {a.test && <span className="badge">Test {a.test}</span>}
                  {a.part && <span className="badge">Part {a.part}</span>}
                  <span className="note">{fmtMB(a.size)}{a.duration !== undefined && ` · ${fmtDuration(a.duration)}`}</span>
                </div>
                <input
                  key={`${a.id}-${a.name}`} className="field" defaultValue={a.name} aria-label="音频名称"
                  onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== a.name) void db.audios.update(a.id!, { name }) }}
                />
                <NativePlayer blob={a.blob} />
              </div>
              <div className="stack-s">
                <WeekSelect label="移到第几周" value={a.week} onChange={(n) => db.audios.update(a.id!, { week: n })} />
                <button className="btn quiet" onClick={() => { if (confirm(`删除「${a.name}」？`)) void db.audios.delete(a.id!) }}>删除</button>
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function PromptLibrary() {
  const prompts = useLiveQuery(() => db.prompts.toArray(), [])
  const [kind, setKind] = useState<'writing' | 'speaking'>('writing')
  const [topic, setTopic] = useState('')
  if (!prompts) return null
  const list = prompts
    .filter((p) => p.kind === kind && (!topic || p.topic === topic))
    .sort((a, b) => (a.week || 99) - (b.week || 99) || a.part.localeCompare(b.part) || a.id! - b.id!)
  const used = prompts.filter((p) => p.kind === kind && p.week).map((p) => p.week).sort((a, b) => a - b)
  return (
    <div className="stack">
      <div className="card stack">
        <div className="row">
          <div className="tabs">
            <button className={`tab ${kind === 'writing' ? 'on' : ''}`} aria-pressed={kind === 'writing'} onClick={() => setKind('writing')}>写作题</button>
            <button className={`tab ${kind === 'speaking' ? 'on' : ''}`} aria-pressed={kind === 'speaking'} onClick={() => setKind('speaking')}>口语题</button>
          </div>
          <select className="field mini" value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="按主题筛选题目">
            <option value="">全部主题</option>
            {TOPICS.map((t) => <option key={t.week} value={t.name}>{t.name}</option>)}
          </select>
        </div>
        <p className="note">
          选用到某一周后，孩子那一周的{kind === 'writing' ? '写作' : '口语'}任务就用这道题；同一周只能选用一道，原来的退回题库。
          没有选用的周，用计划里自带的题。{used.length > 0 && `现在自选了：第 ${used.join('、')} 周。`}
        </p>
      </div>
      {list.length === 0 && <p className="zh">题库里还没有{kind === 'writing' ? '写作' : '口语'}题，去「上传」导入，或载入内置的示例题。</p>}
      {list.map((p) => (
        <div key={p.id} className={`card item ${p.week ? 'picked' : ''}`}>
          <div className="grow stack-s">
            <div className="row-s">
              <span className="badge">{p.part || (kind === 'writing' ? 'Writing' : 'Speaking')}</span>
              {p.target && <span className="note">{p.target} 词</span>}
              {p.topic && <span className="note">{p.topic}</span>}
              {p.week > 0 && <span className="badge st-new">第 {p.week} 周在用</span>}
            </div>
            <p>{p.prompt}</p>
            {p.zh && <p className="note">{p.zh}</p>}
          </div>
          <div className="stack-s">
            <WeekSelect label="选用到第几周" value={p.week} allowNone noneLabel="不选用" onChange={(n) => assignPrompt(p.id!, n)} />
            <button className="btn quiet" onClick={() => { if (confirm('从题库删除这道题？')) void db.prompts.delete(p.id!) }}>删除</button>
          </div>
        </div>
      ))}
    </div>
  )
}
