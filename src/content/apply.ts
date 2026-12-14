import { db as defaultDb, type PetDB } from '../lib/db'
import type { Word } from '../lib/types'
import type { Batch, Change, Item, Prompt, PromptKind } from './types'
import { mergeWord } from './words'

/** 把检查页里勾选的内容写进库，整批记一条导入记录，之后可以撤销 */
export async function applyImport(items: Item[], files: string[], db: PetDB = defaultDb): Promise<Batch> {
  const chosen = items.filter((i) => i.include && i.status !== 'invalid' && i.status !== 'same' && i.status !== 'dup')
  // 音频先读好内容，事务里不能等文件读取
  const audioBlobs = new Map<string, Blob>()
  for (const it of chosen) {
    if (it.kind === 'audio') audioBlobs.set(it.key, new Blob([await it.file.arrayBuffer()], { type: it.file.type || 'audio/mpeg' }))
  }
  const batch: Batch = { at: Date.now(), files, counts: { words: 0, wordsUpdated: 0, prompts: 0, audios: 0 }, changes: [] }
  await db.transaction('rw', [db.words, db.audios, db.prompts, db.batches], async () => {
    batch.id = await db.batches.add(batch)
    const changes: Change[] = []
    for (const it of chosen) {
      if (it.kind === 'words') {
        const old = it.existingId !== undefined ? await db.words.get(it.existingId) : undefined
        if (old) {
          const patch = mergeWord(old, it.data, it.status === 'changed' ? it.choice ?? 'keep' : 'keep')
          if (!Object.keys(patch).length) continue
          await db.words.update(old.id!, patch)
          changes.push({ table: 'words', id: old.id!, before: old })
          batch.counts.wordsUpdated++
        } else {
          const id = await db.words.add({ ...it.data })
          changes.push({ table: 'words', id })
          batch.counts.words++
        }
      } else if (it.kind === 'prompts') {
        const id = await db.prompts.add({ ...it.data, week: 0, addedAt: Date.now(), batchId: batch.id })
        changes.push({ table: 'prompts', id })
        if (it.data.week) changes.push(...(await assignPromptTx(id, it.data.week, db)))
        batch.counts.prompts++
      } else {
        const id = await db.audios.add({
          week: it.week, name: it.meta.title, blob: audioBlobs.get(it.key)!, size: it.file.size, addedAt: Date.now(),
          hash: it.hash, test: it.meta.test, part: it.meta.part, duration: it.duration,
        })
        changes.push({ table: 'audios', id })
        batch.counts.audios++
      }
    }
    batch.changes = changes
    await db.batches.put(batch)
  })
  return batch
}

/** 选用题目到某一周：同一周同一类原来选用的那道退回题库。返回改动（供撤销） */
async function assignPromptTx(id: number, week: number, db: PetDB): Promise<Change[]> {
  const p = await db.prompts.get(id)
  if (!p) return []
  const changes: Change[] = []
  if (week) {
    for (const other of await db.prompts.where('week').equals(week).toArray()) {
      if (other.id === id || other.kind !== p.kind) continue
      changes.push({ table: 'prompts', id: other.id!, before: other })
      await db.prompts.update(other.id!, { week: 0 })
    }
  }
  changes.push({ table: 'prompts', id, before: p })
  await db.prompts.update(id, { week })
  return changes
}

export async function assignPrompt(id: number, week: number, db: PetDB = defaultDb): Promise<void> {
  await db.transaction('rw', db.prompts, () => assignPromptTx(id, week, db))
}

export async function promptForWeek(kind: PromptKind, week: number, db: PetDB = defaultDb): Promise<Prompt | null> {
  return (await db.prompts.where('week').equals(week).filter((p) => p.kind === kind).first()) ?? null
}

/** 撤销一次导入：新加的删掉（单词连学习进度一起），改过的恢复原样。按相反顺序回放 */
export async function undoBatch(id: number, db: PetDB = defaultDb): Promise<void> {
  await db.transaction('rw', [db.words, db.cards, db.audios, db.prompts, db.batches], async () => {
    const batch = await db.batches.get(id)
    if (!batch || batch.undoneAt) return
    for (const c of [...batch.changes].reverse()) {
      const table = db[c.table] as unknown as { put: (v: unknown) => Promise<unknown>; delete: (k: number) => Promise<void> }
      if (c.before) await table.put(c.before)
      else {
        await table.delete(c.id)
        if (c.table === 'words') await db.cards.delete(c.id)
      }
    }
    await db.batches.update(id, { undoneAt: Date.now() })
  })
}

/** 把库里的主题名统一成 12 个标准主题（认不出的不动）。返回改了几个 */
export async function normalizeTopics(classify: (t: string) => { name: string } | undefined, db: PetDB = defaultDb): Promise<number> {
  let n = 0
  await db.transaction('rw', db.words, async () => {
    for (const w of await db.words.toArray()) {
      const m = classify(w.topic)
      if (m && m.name !== w.topic) { await db.words.update(w.id!, { topic: m.name } as Partial<Word>); n++ }
    }
  })
  return n
}
