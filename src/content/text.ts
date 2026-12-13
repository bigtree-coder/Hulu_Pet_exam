import { parseCsvRows } from '../lib/csv'

export interface Decoded { text: string; encoding: string }

/**
 * 读出文本：UTF-8（带不带 BOM 都行）、UTF-16（Excel「Unicode 文本」导出），
 * UTF-8 解码失败时按 GB18030（Windows 版 Excel 存的中文 CSV 常见）读。
 */
export function decodeText(bytes: Uint8Array): Decoded {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'UTF-16' }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'UTF-16' }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, ''), encoding: 'UTF-8' }
  } catch {
    return { text: new TextDecoder('gb18030').decode(bytes), encoding: 'GBK' }
  }
}

/** 根据第一行判断分隔符：Tab（从 Excel 复制粘贴）、逗号、分号、中文逗号 */
export function detectDelimiter(text: string): string {
  const first = text.split(/\r?\n/).find((l) => l.trim()) ?? ''
  const outside = first.replace(/"[^"]*"/g, '')
  const counts: [string, number][] = ['\t', ',', ';', '，'].map((d) => [d, outside.split(d).length - 1])
  counts.sort((a, b) => b[1] - a[1])
  return counts[0][1] > 0 ? counts[0][0] : ','
}

export function parseTable(text: string): { rows: string[][]; delimiter: string } {
  const delimiter = detectDelimiter(text)
  return { rows: parseCsvRows(text, delimiter), delimiter }
}

const normHeader = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s_\-./()（）:：*#]/g, '')

/**
 * 按表头识别列。至少认出 2 列才算有表头，否则返回 null（按默认列顺序读）。
 * 同一列名只认第一次出现的。
 */
export function mapHeader<F extends string>(row: string[], aliases: Record<F, string[]>): Partial<Record<F, number>> | null {
  const map: Partial<Record<F, number>> = {}
  let found = 0
  row.forEach((cell, i) => {
    const h = normHeader(cell)
    for (const field of Object.keys(aliases) as F[]) {
      if (map[field] === undefined && aliases[field].includes(h)) { map[field] = i; found++; break }
    }
  })
  return found >= 2 ? map : null
}

export function pick<F extends string>(row: string[], map: Partial<Record<F, number>>): Partial<Record<F, string>> {
  const out: Partial<Record<F, string>> = {}
  for (const [field, i] of Object.entries(map) as [F, number][]) out[field] = row[i] ?? ''
  return out
}

export const AUDIO_EXT = ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'opus', 'webm', 'flac']
/** 能认出是音频，但 iPad / 浏览器一般放不了 */
export const UNPLAYABLE_AUDIO_EXT = ['wma', 'amr', 'ape', 'ra', 'rm', 'mid', 'midi']
const TABLE_EXT = ['csv', 'tsv', 'txt']
const EXCEL_EXT = ['xlsx', 'xls', 'xlsm', 'numbers', 'et']

export const extOf = (name: string) => /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''

export type FileClass = 'table' | 'audio' | 'excel' | 'other'

export function classifyFile(f: { name: string; type: string }): FileClass {
  const ext = extOf(f.name)
  if (AUDIO_EXT.includes(ext) || UNPLAYABLE_AUDIO_EXT.includes(ext) || (f.type.startsWith('audio/') && !TABLE_EXT.includes(ext))) return 'audio'
  if (TABLE_EXT.includes(ext) || f.type === 'text/csv' || f.type === 'text/plain' || f.type === 'text/tab-separated-values') return 'table'
  if (EXCEL_EXT.includes(ext)) return 'excel'
  return 'other'
}

export const hasCjk = (s: string) => /[㐀-鿿]/.test(s)
/** 常见乱码特征：UTF-8 被当成 Latin-1 / GBK 读，或替换字符 */
export const looksGarbled = (s: string) =>
  /�|锟斤拷|ï»¿/.test(s) ||
  // UTF-8 中文被当成 Latin-1 / Windows-1252 读出来：一个带重音的字母后面跟着控制区字符或弯引号、破折号
  /[Â-ï][\u0080-¿–-›ˆ˜ŒœŠšŸŽžƒ]/.test(s)
