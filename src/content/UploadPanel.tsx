import { useMemo, useRef, useState } from 'react'
import { NativePlayer } from '../components/AudioPlayer'
import { useSettings, useToday } from '../hooks'
import { weekOf } from '../lib/plan'
import { analyse, summarize, type Library, type Source } from './analyse'
import { applyImport, undoBatch } from './apply'
import { browserProbe } from './audio'
import { topicOfWeek } from './topics'
import type { AudioItem, Batch, FileReport, Item, PromptItem, WordItem } from './types'
import {
  downloadText, FIELD_ZH, fmtDuration, fmtMB, IssueList, isTodo, loadLexicon, loadLibrary,
  PROMPT_TEMPLATE, StatusBadge, WeekSelect, WORD_TEMPLATE,
} from './ui'
import { reanalyseWords, type WordContext } from './words'

type Filter = 'all' | 'todo' | 'import' | 'skip'
const FILTERS: [Filter, string][] = [['all', '全部'], ['todo', '要看一下'], ['import', '将导入'], ['skip', '不导入']]
const KIND_ZH = { words: '单词表', prompts: '题目表', audio: '音频', unsupported: '不能导入' }

const BUILTIN = [
  { file: 'pet-words.csv', label: '12 周词表（384 词）' },
  { file: 'sample-prompts.csv', label: '示例写作 / 口语题（16 道）' },
  { file: 'sample-words.csv', label: '20 词示例' },
]

export default function UploadPanel({ goLibrary }: { goLibrary: () => void }) {
  const settings = useSettings()
  const today = useToday()
  const [files, setFiles] = useState<FileReport[]>([])
  const [items, setItems] = useState<Item[]>()
  const [names, setNames] = useState<string[]>([])
  const [filter, setFilter] = useState<Filter>('all')
  const [busy, setBusy] = useState('')
  const [paste, setPaste] = useState('')
  const [drag, setDrag] = useState(false)
  const [done, setDone] = useState<Batch>()
  const [undone, setUndone] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const base = useRef<{ lib: Library; ctx: WordContext }>(undefined)

  const run = async (sources: Source[]) => {
    if (!settings || !sources.length) return
    setBusy('正在检查…')
    setDone(undefined)
    try {
      const lib = await loadLibrary()
      const ctx: WordContext = { defaultWeek: weekOf(today, settings.startDate), lexicon: await loadLexicon() }
      base.current = { lib, ctx }
      const a = await analyse(sources, lib, { ...ctx, probe: browserProbe })
      setFiles(a.files)
      setItems(a.items)
      setNames(sources.map((s) => s.name))
      setFilter(a.items.some(isTodo) ? 'todo' : 'all')
    } finally {
      setBusy('')
    }
  }

  const runBuiltin = async (file: string) => {
    const r = await fetch(file)
    if (r.ok) await run([{ name: file, text: await r.text() }])
  }

  /** 改了单词后整批单词重新校验比对 */
  const updateWords = (fn: (it: WordItem) => WordItem) => {
    setItems((all) => {
      if (!all || !base.current) return all
      const words = reanalyseWords(all.filter((i): i is WordItem => i.kind === 'words').map(fn), base.current.lib.words, base.current.ctx)
      const byKey = new Map(words.map((w) => [w.key, w]))
      return all.map((i) => byKey.get(i.key) ?? i)
    })
  }
  const update = (key: string, patch: Partial<PromptItem> | Partial<AudioItem>) =>
    setItems((all) => all?.map((i) => (i.key === key ? ({ ...i, ...patch } as Item) : i)))

  const doImport = async () => {
    if (!items) return
    setBusy('正在导入…')
    try {
      setDone(await applyImport(items, names))
      setUndone(false)
      setItems(undefined)
      setFiles([])
    } finally {
      setBusy('')
    }
  }

  const sum = items ? summarize(items) : undefined
  const shown = useMemo(() => (items ?? []).filter((i) =>
    filter === 'all' ? true : filter === 'todo' ? isTodo(i) : filter === 'import' ? i.include : !i.include), [items, filter])

  if (!settings) return null

  if (items) {
    const words = shown.filter((i): i is WordItem => i.kind === 'words')
    const prompts = shown.filter((i): i is PromptItem => i.kind === 'prompts')
    const audios = shown.filter((i): i is AudioItem => i.kind === 'audio')
    const weeks = [...new Set(words.map((w) => w.data.week))].sort((a, b) => a - b)
    return (
      <div className="stack">
        <div className="card stack">
          <h2>检查结果</h2>
          <div className="stats">
            <div className="stat"><b>{sum!.import}</b>将导入</div>
            <div className="stat"><b>{sum!.invalid}</b>有错误，不导入</div>
            <div className="stat"><b>{sum!.skipped}</b>已存在或重复，跳过</div>
            <div className="stat"><b>{sum!.changed + sum!.warnings}</b>建议看一下</div>
          </div>
          {files.map((f) => (
            <div key={f.name} className="file-report">
              <b>{f.name}</b> <span className="badge">{KIND_ZH[f.kind]}</span> {f.count > 0 && <span className="note">{f.count} 条</span>}
              <IssueList issues={f.notes} />
            </div>
          ))}
        </div>

        <div className="tabs" role="tablist" aria-label="筛选">
          {FILTERS.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={filter === k} className={`tab ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>
              {label}（{(items ?? []).filter((i) => k === 'all' || (k === 'todo' ? isTodo(i) : k === 'import' ? i.include : !i.include)).length}）
            </button>
          ))}
        </div>
        {shown.length === 0 && <p className="zh">这一栏没有内容。</p>}

        {weeks.map((wk) => {
          const group = words.filter((w) => w.data.week === wk)
          const topic = topicOfWeek(wk)
          return (
            <details key={`w${wk}`} className="card group" open={group.length <= 40 || group.some(isTodo)}>
              <summary>
                <span className="grow">单词 · 第 {wk} 周 <span className="note">{topic.zh}</span></span>
                <span className="note">{group.length} 个 · 导入 {group.filter((g) => g.include).length}</span>
              </summary>
              <div className="row group-bulk">
                <span className="note">整组改到</span>
                <WeekSelect label={`第 ${wk} 周这组单词改到第几周`} value={wk} onChange={(n) => {
                  const keys = new Set(group.map((g) => g.key))
                  updateWords((it) => (keys.has(it.key) ? { ...it, raw: { ...it.raw, week: String(n) } } : it))
                }} />
              </div>
              {group.map((it) => <WordRow key={it.key} it={it} updateWords={updateWords} />)}
            </details>
          )
        })}

        {prompts.length > 0 && (
          <div className="card group">
            <h2>写作 / 口语题目 <span className="note">{prompts.length} 道</span></h2>
            {prompts.map((it) => (
              <div key={it.key} className={`item ${it.include ? '' : 'off'}`}>
                <input type="checkbox" aria-label={`导入这道题`} checked={it.include} disabled={['invalid', 'same', 'dup'].includes(it.status)} onChange={(e) => update(it.key, { include: e.target.checked })} />
                <div className="grow stack-s">
                  <div className="row-s">
                    <StatusBadge status={it.status} />
                    <span className="badge">{it.data.kind === 'writing' ? '写作' : '口语'}{it.data.part && ` · ${it.data.part}`}</span>
                    {it.data.target && <span className="note">{it.data.target} 词</span>}
                    {it.data.topic && <span className="note">{it.data.topic}</span>}
                  </div>
                  <p>{it.data.prompt || <span className="note">（空）</span>}</p>
                  {it.data.zh && <p className="note">{it.data.zh}</p>}
                  <IssueList issues={it.issues} />
                </div>
                <WeekSelect label="选用到第几周" value={it.data.week} allowNone noneLabel="只存进题库" disabled={!it.include}
                  onChange={(n) => update(it.key, { data: { ...it.data, week: n } })} />
              </div>
            ))}
          </div>
        )}

        {audios.length > 0 && (
          <div className="card group">
            <h2>听力音频 <span className="note">{audios.length} 个</span></h2>
            {audios.map((it) => (
              <div key={it.key} className={`item ${it.include ? '' : 'off'}`}>
                <input type="checkbox" aria-label={`导入 ${it.source}`} checked={it.include} disabled={['invalid', 'same', 'dup'].includes(it.status)} onChange={(e) => update(it.key, { include: e.target.checked })} />
                <div className="grow stack-s">
                  <div className="row-s">
                    <StatusBadge status={it.status} />
                    {it.meta.test && <span className="badge">Test {it.meta.test}</span>}
                    {it.meta.part && <span className="badge">Part {it.meta.part}</span>}
                    <span className="note">{fmtMB(it.file.size)}{it.duration !== undefined && ` · ${fmtDuration(it.duration)}`}</span>
                  </div>
                  <input className="field" aria-label="音频名称" value={it.meta.title} disabled={!it.include}
                    onChange={(e) => update(it.key, { meta: { ...it.meta, title: e.target.value } })} />
                  {it.status !== 'invalid' && <NativePlayer blob={it.file} />}
                  <IssueList issues={it.issues} />
                </div>
                <WeekSelect label="放到第几周" value={it.week} disabled={!it.include} onChange={(n) => update(it.key, { week: n })} />
              </div>
            ))}
          </div>
        )}

        <div className="sticky-bar">
          <button className="btn quiet" onClick={() => { setItems(undefined); setFiles([]) }}>取消</button>
          <button className="btn grow" disabled={!sum!.import || !!busy} onClick={doImport}>{busy || `导入 ${sum!.import} 项`}</button>
        </div>
      </div>
    )
  }

  return (
    <div className="stack">
      {done && (
        <div className="card done stack">
          <h2>{undone ? '已撤销这次导入' : '导入完成'}</h2>
          {!undone && (
            <p>
              新单词 {done.counts.words} 个，更新 {done.counts.wordsUpdated} 个；题目 {done.counts.prompts} 道；音频 {done.counts.audios} 个。
            </p>
          )}
          <div className="row">
            {!undone && <button className="btn" onClick={goLibrary}>去内容库看看</button>}
            {!undone && (
              <button className="btn quiet" onClick={async () => {
                if (!confirm('撤销这次导入？新加的内容会删掉（包括这些单词的学习进度），改过的恢复原样。')) return
                await undoBatch(done.id!)
                setUndone(true)
              }}>撤销这次导入</button>
            )}
          </div>
        </div>
      )}

      <div
        className={`card stack dropzone ${drag ? 'drag' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); void run([...e.dataTransfer.files].map((f) => ({ name: f.name, file: f }))) }}
      >
        <h2>上传内容</h2>
        <p className="note">
          可以一次选多个文件，混在一起也行：单词表（CSV / TSV / TXT）、写作和口语题目表、听力音频（MP3 / M4A / WAV 等）。
          上传后先检查，确认无误再导入，不会直接改动现有内容。
        </p>
        <input
          ref={fileRef} type="file" multiple hidden aria-label="选择文件"
          accept=".csv,.tsv,.txt,.xlsx,.xls,audio/*,.mp3,.m4a,.aac,.wav,.ogg,.flac,.wma"
          onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; void run(fs.map((f) => ({ name: f.name, file: f }))) }}
        />
        <button className="btn big" disabled={!!busy} onClick={() => fileRef.current?.click()}>{busy || '选择文件'}</button>
        <p className="note center">在电脑上也可以把文件直接拖到这里</p>
      </div>

      <div className="card stack">
        <h2>粘贴表格</h2>
        <p className="note">在 Excel 或 Numbers 里选中单元格复制，粘贴到这里；第一行写表头（如 单词、释义、周次）更准确。只有一列英文单词也可以，释义会从内置词表补。</p>
        <textarea className="field paste" value={paste} onChange={(e) => setPaste(e.target.value)} aria-label="粘贴的表格" placeholder={'单词\t释义\t周次\nabroad\t在国外\t4'} />
        <button className="btn" disabled={!paste.trim() || !!busy} onClick={() => run([{ name: '粘贴的内容', text: paste }])}>检查粘贴的内容</button>
      </div>

      <div className="card stack">
        <h2>内置资料</h2>
        <p className="note">同样会先检查；已经导入过的会自动跳过。</p>
        <div className="row">
          {BUILTIN.map((b) => <button key={b.file} className="btn ghost" disabled={!!busy} onClick={() => runBuiltin(b.file)}>{b.label}</button>)}
        </div>
      </div>

      <div className="card stack">
        <h2>格式说明和模板</h2>
        <div className="row">
          <button className="btn quiet" onClick={() => downloadText('单词表模板.csv', WORD_TEMPLATE)}>下载单词表模板</button>
          <button className="btn quiet" onClick={() => downloadText('题目模板.csv', PROMPT_TEMPLATE)}>下载题目模板</button>
        </div>
        <ul className="note">
          <li>单词表：列可以是任意顺序，靠表头识别（word / 单词、meaning / 释义、example / 例句、topic / 主题、week / 周次、spelling / 拼写）。没有表头时按 word, pos, meaning_zh, example_en, topic, week, need_spelling 的顺序读。</li>
          <li>题目表：必须有表头，至少有 type（writing / speaking）和 prompt（题目）两列；part 写 email / article / story 或 Part 1–4；填了 week 就选用到那一周。</li>
          <li>音频：文件名里带 Test 2、Part 3、第2套、第三部分 之类会自动认出，并按计划建议放到哪一周。</li>
          <li>Excel 文件请另存为「CSV（UTF-8）」，或者直接复制粘贴；Windows 版 Excel 存的 GBK 编码 CSV 也能读。</li>
        </ul>
      </div>
    </div>
  )
}

function WordRow({ it, updateWords }: { it: WordItem; updateWords: (fn: (it: WordItem) => WordItem) => void }) {
  const set = (patch: Partial<WordItem>) => updateWords((x) => (x.key === it.key ? { ...x, ...patch } : x))
  const setRaw = (field: keyof WordItem['raw'], v: string) => set({ raw: { ...it.raw, [field]: v }, edited: true })
  const importable = ['new', 'fill', 'changed'].includes(it.status)
  return (
    <div className={`item ${it.include ? '' : 'off'}`}>
      <input type="checkbox" aria-label={`导入 ${it.data.word || '这一行'}`} checked={it.include} disabled={!importable} onChange={(e) => set({ userInclude: e.target.checked })} />
      <div className="grow stack-s">
        <div className="row-s">
          <StatusBadge status={it.status} />
          <b>{it.data.word || <span className="note">（无单词）</span>}</b>
          {it.data.pos && <span className="note">{it.data.pos}</span>}
          <span>{it.data.meaningZh}</span>
          {it.data.needSpelling && <span className="badge">拼写</span>}
        </div>
        {it.data.exampleEn && <p className="note">{it.data.exampleEn}</p>}
        <p className="note">{it.source} 第 {it.line} 行 · {it.data.topic}</p>
        {it.diff && it.diff.length > 0 && (
          <ul className="issues">
            {it.diff.map((d) => <li key={d.field}>{FIELD_ZH[d.field]}：{d.from || '（空）'} → {d.to}</li>)}
          </ul>
        )}
        {it.status === 'changed' && (
          <select className="field mini" aria-label={`${it.data.word} 保留还是替换`} value={it.choice} onChange={(e) => set({ choice: e.target.value as 'keep' | 'replace' })}>
            <option value="keep">保留现有内容（只补上空着的）</option>
            <option value="replace">用新内容覆盖</option>
          </select>
        )}
        {(it.status === 'invalid' || it.edited) && (
          <div className="row-s">
            <input className="field mini" aria-label="改单词" value={it.raw.word ?? ''} placeholder="单词" onChange={(e) => setRaw('word', e.target.value)} />
            <input className="field mini" aria-label="改释义" value={it.raw.meaningZh ?? ''} placeholder="中文释义" onChange={(e) => setRaw('meaningZh', e.target.value)} />
            <input className="field mini grow" aria-label="改例句" value={it.raw.exampleEn ?? ''} placeholder="英文例句" onChange={(e) => setRaw('exampleEn', e.target.value)} />
          </div>
        )}
        <IssueList issues={it.issues} />
      </div>
      <WeekSelect label={`${it.data.word} 放到第几周`} value={it.data.week} disabled={it.status === 'invalid'} onChange={(n) => set({ raw: { ...it.raw, week: String(n) } })} />
    </div>
  )
}
