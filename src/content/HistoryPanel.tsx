import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { undoBatch } from './apply'

const fmt = (t: number) => {
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export default function HistoryPanel() {
  const batches = useLiveQuery(() => db.batches.orderBy('at').reverse().toArray(), [])
  if (!batches) return null
  return (
    <div className="stack">
      <p className="note">每次导入记一条。撤销会删掉那次新加的内容（单词连学习进度一起），并把那次改过的内容恢复原样；撤销后再做的修改会被覆盖。</p>
      {batches.length === 0 && <p className="zh">还没有导入记录。</p>}
      {batches.map((b) => (
        <div key={b.id} className={`card stack ${b.undoneAt ? 'off' : ''}`}>
          <div className="row spread">
            <b>{fmt(b.at)}</b>
            {b.undoneAt ? <span className="badge">已撤销 · {fmt(b.undoneAt)}</span> : (
              <button className="btn quiet" onClick={async () => {
                if (confirm('撤销这次导入？新加的内容会删掉（包括这些单词的学习进度），改过的恢复原样。')) await undoBatch(b.id!)
              }}>撤销</button>
            )}
          </div>
          <p className="note">{b.files.join('、')}</p>
          <p>新单词 {b.counts.words}，更新单词 {b.counts.wordsUpdated}，题目 {b.counts.prompts}，音频 {b.counts.audios}</p>
        </div>
      ))}
    </div>
  )
}
