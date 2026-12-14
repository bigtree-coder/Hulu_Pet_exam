import { useState } from 'react'
import { ParentGate } from '../components/ParentGate'
import HealthPanel from './HealthPanel'
import HistoryPanel from './HistoryPanel'
import LibraryPanel from './LibraryPanel'
import UploadPanel from './UploadPanel'

const TABS = ['上传', '内容库', '体检', '导入记录'] as const
type Tab = (typeof TABS)[number]

/** 内容中心：上传 → 检查（校验、去重、比对）→ 归类导入；内容库里筛选、整理、选用到每一周 */
export default function ContentCenter() {
  return <ParentGate><Center /></ParentGate>
}

function Center() {
  const [tab, setTab] = useState<Tab>('上传')
  return (
    <div className="stack">
      <h1>内容中心</h1>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`tab ${tab === t ? 'on' : ''}`} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>
      {tab === '上传' && <UploadPanel goLibrary={() => setTab('内容库')} />}
      {tab === '内容库' && <LibraryPanel />}
      {tab === '体检' && <HealthPanel />}
      {tab === '导入记录' && <HistoryPanel />}
    </div>
  )
}
