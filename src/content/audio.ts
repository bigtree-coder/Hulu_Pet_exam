import { audioTitle } from '../lib/store'
import { extOf, UNPLAYABLE_AUDIO_EXT } from './text'
import type { AudioItem, AudioMeta, Issue } from './types'

const CN_NUM = '一二三四五六七八九十'
const num = (s: string) => (CN_NUM.includes(s) ? CN_NUM.indexOf(s) + 1 : Number(s))

/** 从文件名认出第几套、第几部分、第几轨：「Test 2 Part 3」「T2P3」「第2套 第三部分」「Track 05」 */
export function parseAudioName(name: string): AudioMeta {
  const base = name.replace(/\.[^.]+$/, '').normalize('NFKC').replace(/_+/g, ' ')
  const meta: AudioMeta = { title: audioTitle(name) }
  const test = /\btest\s*0?(\d{1,2})|第\s*([0-9一二三四五六七八九十]{1,2})\s*套|(?:^|[^a-z])t\s?0?(\d{1,2})(?=p|\b|_)/i.exec(base)
  if (test) meta.test = num(test[1] ?? test[2] ?? test[3])
  const part = /\bpart\s*0?([1-4])\b|第\s*([1-4一二三四])\s*部分|(?:^|[^a-z])p\s?([1-4])(?![0-9])/i.exec(base)
  if (part) meta.part = num(part[1] ?? part[2] ?? part[3])
  const track = /\btrack\s*0?(\d{1,3})|^(\d{1,3})(?=[\s._-])/i.exec(base)
  if (track) meta.track = Number(track[1] ?? track[2])
  return meta
}

/** 按计划里第一次练这个 Part 的周给建议；认不出 Part 用默认周 */
export const PART_WEEK: Record<number, number> = { 1: 2, 2: 3, 3: 5, 4: 7 }
export function suggestAudioWeek(meta: AudioMeta, defaultWeek: number): number {
  return meta.part ? PART_WEEK[meta.part] : defaultWeek
}

export type Probe = (file: Blob) => Promise<{ ok: boolean; duration?: number }>

/** 在浏览器里试着读出时长，读不出说明这台设备放不了 */
export const browserProbe: Probe = (file) =>
  new Promise((resolve) => {
    const a = document.createElement('audio')
    const url = URL.createObjectURL(file)
    const done = (r: { ok: boolean; duration?: number }) => { clearTimeout(timer); URL.revokeObjectURL(url); a.removeAttribute('src'); resolve(r) }
    const timer = setTimeout(() => done({ ok: true }), 10_000)
    a.preload = 'metadata'
    a.onloadedmetadata = () => done({ ok: true, duration: Number.isFinite(a.duration) ? a.duration : undefined })
    a.onerror = () => done({ ok: false })
    a.src = url
  })

export async function hashFile(file: Blob & { name?: string }): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
  }
  return `size:${file.size}:${file.name ?? ''}`
}

const MB = 1048576

export async function analyseAudio(
  files: File[],
  opts: { existingHashes: Set<string>; defaultWeek: number; probe: Probe },
): Promise<AudioItem[]> {
  const seen = new Map<string, string>()
  const items: AudioItem[] = []
  for (const [i, file] of files.entries()) {
    const issues: Issue[] = []
    const meta = parseAudioName(file.name)
    const base: AudioItem = {
      kind: 'audio', key: `a${i}`, source: file.name, file, meta, week: suggestAudioWeek(meta, opts.defaultWeek),
      hash: '', issues, status: 'new', include: true,
    }
    if (meta.part) issues.push({ level: 'info', msg: `认出是 Part ${meta.part}，建议放到第 ${base.week} 周` })
    if (UNPLAYABLE_AUDIO_EXT.includes(extOf(file.name))) {
      issues.push({ level: 'error', msg: `.${extOf(file.name)} 格式 iPad 放不了，请先转成 MP3` })
      items.push({ ...base, status: 'invalid', include: false }); continue
    }
    if (file.size === 0) {
      issues.push({ level: 'error', msg: '空文件' })
      items.push({ ...base, status: 'invalid', include: false }); continue
    }
    if (file.size > 150 * MB) issues.push({ level: 'warn', msg: `文件很大（${(file.size / MB).toFixed(0)} MB），会占不少设备空间` })
    const hash = await hashFile(file)
    base.hash = hash
    if (opts.existingHashes.has(hash)) {
      issues.push({ level: 'info', msg: '已经上传过同一个文件' })
      items.push({ ...base, status: 'same', include: false }); continue
    }
    if (seen.has(hash)) {
      issues.push({ level: 'info', msg: `和「${seen.get(hash)}」是同一个文件` })
      items.push({ ...base, status: 'dup', include: false }); continue
    }
    seen.set(hash, file.name)
    const probe = await opts.probe(file)
    if (!probe.ok) {
      issues.push({ level: 'error', msg: '这台设备放不了这个音频（格式不支持或文件损坏）' })
      items.push({ ...base, status: 'invalid', include: false }); continue
    }
    base.duration = probe.duration
    if (probe.duration !== undefined && probe.duration < 3) issues.push({ level: 'warn', msg: `只有 ${probe.duration.toFixed(1)} 秒，确认是完整的音频` })
    if (probe.duration !== undefined && probe.duration > 3600) issues.push({ level: 'warn', msg: '超过 1 小时，确认不是好几套拼在一起' })
    items.push(base)
  }
  return items
}
