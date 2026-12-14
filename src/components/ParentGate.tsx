import { useEffect, useState, type ReactNode } from 'react'
import { useSettings } from '../hooks'
import { checkPassword, hashPassword } from '../lib/hash'
import { saveSettings } from '../lib/store'
import type { Settings } from '../lib/types'

// 家长区（家长面板、内容中心）共用一次解锁；刷新页面后需要重新输入
let unlocked = false
const listeners = new Set<() => void>()

function useUnlocked(): boolean {
  const [u, setU] = useState(unlocked)
  useEffect(() => {
    const l = () => setU(unlocked)
    listeners.add(l)
    return () => { listeners.delete(l) }
  }, [])
  return u
}

function unlock() {
  unlocked = true
  listeners.forEach((l) => l())
}

export function ParentGate({ children }: { children: ReactNode }) {
  const settings = useSettings()
  const ok = useUnlocked()
  if (!settings) return null
  if (!ok) return <Gate settings={settings} onOpen={unlock} />
  return <>{children}</>
}

function Gate({ settings, onOpen }: { settings: Settings; onOpen: () => void }) {
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [msg, setMsg] = useState('')
  const first = !settings.passHash
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (first) {
      if (pw.length < 4) return setMsg('密码至少 4 位')
      if (pw !== pw2) return setMsg('两次输入不一致')
      await saveSettings({ passHash: await hashPassword(pw) })
      onOpen()
    } else if (await checkPassword(pw, settings.passHash)) onOpen()
    else setMsg('密码不对')
  }
  return (
    <form className="card stack" onSubmit={submit}>
      <h1>家长面板</h1>
      <p className="zh">{first ? '第一次进入，请设置一个家长密码。' : '请输入家长密码。'}</p>
      <input className="field" type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="密码" autoFocus aria-label="密码" />
      {first && <input className="field" type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} placeholder="再输入一次" aria-label="再输入一次密码" />}
      {msg && <p>{msg}</p>}
      <button className="btn big">{first ? '设置并进入' : '进入'}</button>
    </form>
  )
}

