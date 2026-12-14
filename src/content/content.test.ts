import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PetDB } from '../lib/db'
import { parseWordCsv } from '../lib/csv'
import type { Word } from '../lib/types'
import { analyse, summarize } from './analyse'
import { applyImport, assignPrompt, normalizeTopics, promptForWeek, undoBatch } from './apply'
import { analyseAudio, parseAudioName } from './audio'
import { coverage, libraryIssues } from './health'
import { analysePrompts, validatePrompt } from './prompts'
import { classifyFile, decodeText, detectDelimiter } from './text'
import { classifyTopic } from './topics'
import type { AudioItem, PromptItem, WordItem } from './types'
import { diffWord, mergeWord, normalizePos, parseSpelling, validateWord } from './words'

const lexicon = new Map(parseWordCsv(readFileSync('public/pet-words.csv', 'utf8')).words.map((w) => [w.word.toLowerCase(), w]))
const ctx = { defaultWeek: 3, lexicon }
const w = (over: Partial<Word> = {}): Word => ({ word: 'apple', pos: 'n', meaningZh: '苹果', exampleEn: 'I eat an apple.', topic: 'food & shopping', week: 2, needSpelling: false, ...over })
const okProbe = async () => ({ ok: true, duration: 60 })
const file = (name: string, content: string, type = '') => new File([content], name, { type })

describe('读取文件', () => {
  it('UTF-8（含 BOM）、GBK、UTF-16 都能读出中文', () => {
    const utf8 = new TextEncoder().encode('﻿word,meaning\napple,苹果')
    expect(decodeText(utf8)).toEqual({ text: 'word,meaning\napple,苹果', encoding: 'UTF-8' })
    // 「苹果」的 GBK 编码
    const gbk = new Uint8Array([...new TextEncoder().encode('apple,'), 0xc6, 0xbb, 0xb9, 0xfb])
    expect(decodeText(gbk)).toEqual({ text: 'apple,苹果', encoding: 'GBK' })
    const u16 = new Uint8Array([0xff, 0xfe, ...[...'a,苹'].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])])
    expect(decodeText(u16).text).toBe('a,苹')
  })

  it('识别分隔符和文件类型', () => {
    expect(detectDelimiter('word\tmeaning\napple\t苹果')).toBe('\t')
    expect(detectDelimiter('"a,b";c;d')).toBe(';')
    expect(detectDelimiter('apple')).toBe(',')
    expect(classifyFile({ name: 'Test 1.MP3', type: '' })).toBe('audio')
    expect(classifyFile({ name: 'list.csv', type: '' })).toBe('table')
    expect(classifyFile({ name: 'list.xlsx', type: '' })).toBe('excel')
    expect(classifyFile({ name: 'book.pdf', type: 'application/pdf' })).toBe('other')
  })
})

describe('主题归类', () => {
  it('各种写法归到 12 个标准主题', () => {
    expect(classifyTopic('daily life & school')?.week).toBe(1)
    expect(classifyTopic('School')?.week).toBe(1)
    expect(classifyTopic('Travel')?.week).toBe(4)
    expect(classifyTopic('旅游')?.week).toBe(4)
    expect(classifyTopic('Weather and animals')?.week).toBe(5)
    expect(classifyTopic('my house')?.week).toBe(9)
    expect(classifyTopic('schoolbag')).toBeUndefined() // 不按半个词匹配
    expect(classifyTopic('')).toBeUndefined()
    expect(classifyTopic('astronomy')).toBeUndefined()
  })
})

describe('单词校验', () => {
  it('完整的一行：标准化词性、拼写、主题，按主题推出周次', () => {
    const { data, issues } = validateWord({ word: ' Ｔicket ', pos: 'Noun', meaningZh: '票', exampleEn: 'I bought a ticket.', topic: 'Travel', needSpelling: '是' }, ctx)
    expect(data).toEqual({ word: 'Ticket', pos: 'n', meaningZh: '票', exampleEn: 'I bought a ticket.', topic: 'travel & transport', week: 4, needSpelling: true })
    expect(issues.every((i) => i.level === 'info')).toBe(true)
  })

  it('缺单词、单词是中文、有怪字符 → 错误', () => {
    expect(validateWord({ word: '', meaningZh: '票' }, ctx).issues[0]).toEqual({ level: 'error', msg: '缺少单词' })
    expect(validateWord({ word: '票', meaningZh: '票' }, ctx).issues.some((i) => i.level === 'error')).toBe(true)
    expect(validateWord({ word: 'tic@ket', meaningZh: '票' }, ctx).issues.some((i) => i.level === 'error')).toBe(true)
  })

  it('单词和释义填反了会自动对调', () => {
    const r = validateWord({ word: '票', meaningZh: 'ticket', week: '4' }, ctx)
    expect(r.data.word).toBe('ticket')
    expect(r.data.meaningZh).toBe('票')
    expect(r.issues.some((i) => i.msg.includes('对调'))).toBe(true)
  })

  it('只有英文单词时，从内置词表补释义、例句和归类；内置词表里没有的报错', () => {
    const r = validateWord({ word: 'luggage' }, ctx)
    expect(r.data).toMatchObject({ meaningZh: '行李', exampleEn: 'We put our luggage in the car.', week: 4, topic: 'travel & transport' })
    expect(r.issues.some((i) => i.level === 'error')).toBe(false)
    expect(validateWord({ word: 'xylophone' }, ctx).issues).toContainEqual({ level: 'error', msg: '缺少中文释义' })
  })

  it('例句问题、周次越界、未知主题、乱码 → 提醒但能导入', () => {
    const msgs = (raw: Parameters<typeof validateWord>[0]) => validateWord(raw, ctx).issues.filter((i) => i.level === 'warn').map((i) => i.msg).join('|')
    expect(msgs({ word: 'zebra', meaningZh: '斑马', exampleEn: 'I like animals.', week: '5' })).toContain('例句里没有出现这个词')
    expect(msgs({ word: 'zebra', meaningZh: '斑马', week: '5' })).toContain('没有例句')
    expect(msgs({ word: 'zebra', meaningZh: '斑马', week: '15', topic: 'animals' })).toContain('不在 1–12')
    expect(validateWord({ word: 'zebra', meaningZh: '斑马', week: '15', topic: 'animals' }, ctx).data.week).toBe(5)
    expect(msgs({ word: 'zebra', meaningZh: '斑马', topic: 'Astronomy' })).toContain('暂放到第 3 周')
    expect(msgs({ word: 'zebra', meaningZh: 'æ–‘é©¬', week: '5' })).toContain('乱码')
  })

  it('词性、拼写标记的写法', () => {
    expect(normalizePos('Adj.')).toBe('adj')
    expect(normalizePos('名词')).toBe('n')
    expect(normalizePos('phrasal verb')).toBe('phr v')
    expect(normalizePos('zzz')).toBeUndefined()
    expect(parseSpelling('TRUE')).toBe(true)
    expect(parseSpelling('否')).toBe(false)
    expect(parseSpelling('')).toBe(false)
    expect(parseSpelling('maybe')).toBeUndefined()
  })

  it('与词库比对：一样 / 只补全 / 有冲突；合并时保留或替换', () => {
    const old = w({ exampleEn: '' })
    expect(diffWord(w(), w()).status).toBe('same')
    expect(diffWord(old, w()).status).toBe('fill')
    const changed = diffWord(w(), w({ meaningZh: '苹果；苹果树', week: 3 }))
    expect(changed.status).toBe('changed')
    expect(changed.diff.map((d) => d.field)).toEqual(['meaningZh', 'week'])
    expect(mergeWord(old, w({ meaningZh: '新释义' }), 'keep')).toEqual({ exampleEn: 'I eat an apple.' })
    expect(mergeWord(old, w({ meaningZh: '新释义' }), 'replace')).toEqual({ meaningZh: '新释义', exampleEn: 'I eat an apple.' })
    // 新表没标拼写，不会把词库里的拼写标记取消
    expect(diffWord(w({ needSpelling: true }), w()).status).toBe('same')
  })
})

describe('题目校验', () => {
  it('写作题：类型、题型、词数、周次', () => {
    const r = validatePrompt({ kind: '写作', part: '邮件', prompt: 'Write an email to your friend about your weekend.', target: '约100词', week: '第6周' })
    expect(r.data).toMatchObject({ kind: 'writing', part: 'email', target: 100, week: 6 })
    expect(r.issues.filter((i) => i.level !== 'info')).toEqual([])
  })

  it('口语题：Part 认得中文写法；缺类型时按题型推断', () => {
    expect(validatePrompt({ part: '第三部分', prompt: 'Talk about these five presents for your teacher.' }).data).toMatchObject({ kind: 'speaking', part: 'Part 3' })
    expect(validatePrompt({ part: 'story', prompt: 'Write a story that begins: The door was open.' }).data).toMatchObject({ kind: 'writing', part: 'story', target: 100 })
  })

  it('缺题目、认不出类型 → 错误；词数离谱 → 提醒并修正', () => {
    expect(validatePrompt({ kind: 'writing', prompt: '' }).issues).toContainEqual({ level: 'error', msg: '缺少题目内容' })
    expect(validatePrompt({ kind: 'maths', prompt: 'What is two plus two? Explain your answer.' }).issues.some((i) => i.level === 'error')).toBe(true)
    const r = validatePrompt({ kind: 'writing', part: 'article', prompt: 'Write an article about your favourite place.', target: '500' })
    expect(r.data.target).toBe(200)
  })

  it('批内去重、题库已有跳过、同一周只选用一道', () => {
    const rows = [
      { kind: 'writing', part: 'email', prompt: 'Write an email to Sam about your new school.', week: '5' },
      { kind: 'writing', part: 'email', prompt: 'Write an email to Sam about your new school!', week: '5' },
      { kind: 'writing', part: 'story', prompt: 'Write a story that begins: It was raining.', week: '5' },
      { kind: 'speaking', part: 'Part 1', prompt: 'Tell me about your best friend and your family.' },
    ].map((raw, i) => ({ source: 'p.csv', line: i + 2, raw }))
    const existing = [{ ...validatePrompt({ kind: 'speaking', part: 'Part 1', prompt: 'Tell me about your best friend and your family.' }).data, id: 1 }]
    const items = analysePrompts(rows, existing)
    expect(items.map((i) => i.status)).toEqual(['new', 'dup', 'new', 'same'])
    expect(items[0].data.week).toBe(0)
    expect(items[2].data.week).toBe(5)
  })
})

describe('音频', () => {
  it('从文件名认出套、部分、轨', () => {
    expect(parseAudioName('Test 2 Part 3.mp3')).toMatchObject({ title: 'Test 2 Part 3', test: 2, part: 3 })
    expect(parseAudioName('PET_T1P4.mp3')).toMatchObject({ test: 1, part: 4 })
    expect(parseAudioName('第2套 第三部分.m4a')).toMatchObject({ test: 2, part: 3 })
    expect(parseAudioName('05 Listening.mp3')).toMatchObject({ track: 5 })
    expect(parseAudioName('Track_12.mp3')).toMatchObject({ track: 12, title: 'Track 12' })
    expect(parseAudioName('Pop song.mp3')).toEqual({ title: 'Pop song' })
  })

  it('查重、格式、空文件、放不了；按 Part 建议周次', async () => {
    const files = [
      file('Test 1 Part 1.mp3', 'aaa'), file('copy.mp3', 'aaa'), file('old.mp3', 'zzz'),
      file('song.wma', 'bbb'), file('empty.mp3', ''), file('broken.mp3', 'ccc'), file('Full test.mp3', 'ddd'),
    ]
    const existing = new Set([(await analyseAudio([file('x.mp3', 'zzz')], { existingHashes: new Set(), defaultWeek: 1, probe: okProbe }))[0].hash])
    const probe = async (f: Blob) => ({ ok: (await f.text()) !== 'ccc', duration: 2 })
    const items = await analyseAudio(files, { existingHashes: existing, defaultWeek: 6, probe })
    expect(items.map((i) => i.status)).toEqual(['new', 'dup', 'same', 'invalid', 'invalid', 'invalid', 'new'])
    expect(items[0].week).toBe(2)
    expect(items[6].week).toBe(6)
    expect(items[0].issues.some((i) => i.msg.includes('只有 2.0 秒'))).toBe(true)
  })
})

describe('一批上传：识别、校验、导入、撤销', () => {
  let n = 0
  const fresh = () => new PetDB(`content-${n++}`)
  const lib = async (db: PetDB) => ({
    words: await db.words.toArray(), prompts: await db.prompts.toArray(),
    audioHashes: new Set((await db.audios.toArray()).map((a) => a.hash!).filter(Boolean)),
  })

  it('混合上传：单词表（中文表头、任意列序）+ 题目表 + 音频 + Excel', async () => {
    const db = fresh()
    await db.words.add(w())
    const sources = [
      { name: 'words.csv', file: file('words.csv', '释义,单词,周次\n苹果,apple,2\n香蕉,banana,2\n,cherry,2\n行李,luggage,\n') },
      { name: 'prompts.csv', file: file('prompts.csv', 'type,part,prompt,week\nwriting,email,Write an email to Alex about a film you saw.,6\n') },
      { name: 'Test 1 Part 2.mp3', file: file('Test 1 Part 2.mp3', 'audio') },
      { name: 'list.xlsx', file: file('list.xlsx', 'x') },
      { name: '粘贴的内容', text: 'word\tmeaning\ttopic\nzebra\t斑马\tanimals' },
    ]
    const a = await analyse(sources, await lib(db), { ...ctx, probe: okProbe })
    expect(a.files.map((f) => [f.name, f.kind, f.count])).toEqual([
      ['words.csv', 'words', 4], ['prompts.csv', 'prompts', 1], ['list.xlsx', 'unsupported', 0], ['粘贴的内容', 'words', 1], ['Test 1 Part 2.mp3', 'audio', 1],
    ])
    const words = a.items.filter((i): i is WordItem => i.kind === 'words')
    expect(words.map((i) => [i.data.word, i.status])).toEqual([['apple', 'same'], ['banana', 'new'], ['cherry', 'invalid'], ['luggage', 'new'], ['zebra', 'new']])
    expect(words[3].data.week).toBe(4)
    expect(words[4].data).toMatchObject({ topic: 'nature, weather & animals', week: 5 })
    expect(a.items.find((i): i is AudioItem => i.kind === 'audio')!.week).toBe(3)
    expect(summarize(a.items)).toMatchObject({ import: 5, invalid: 1, skipped: 1 })
  })

  it('导入写进各表；选用的题目替换原来那周的；整批撤销后恢复原样', async () => {
    const db = fresh()
    const appleId = await db.words.add(w({ exampleEn: '' }))
    await db.cards.put({ wordId: appleId, box: 3, dueDate: '2026-12-20', lapses: 0, known: false })
    const oldPrompt = await db.prompts.add({ ...validatePrompt({ kind: 'writing', part: 'email', prompt: 'Write an email to your cousin about the holidays.' }).data, week: 6 })
    const sources = [
      { name: 'w.csv', text: 'word,meaning,example,week\napple,苹果,I eat an apple.,2\nbanana,香蕉,A banana is yellow.,2' },
      { name: 'p.csv', text: 'type,part,prompt,week\nwriting,email,Write an email to Alex about a film you saw.,6' },
      { name: 'Test 3.mp3', file: file('Test 3.mp3', 'sound') },
    ]
    const a = await analyse(sources, await lib(db), { ...ctx, probe: okProbe })
    expect(a.items.find((i) => i.kind === 'words' && i.data.word === 'apple')!.status).toBe('fill')
    const batch = await applyImport(a.items, sources.map((s) => s.name), db)
    expect(batch.counts).toEqual({ words: 1, wordsUpdated: 1, prompts: 1, audios: 1 })
    expect((await db.words.get(appleId))!.exampleEn).toBe('I eat an apple.')
    expect((await db.cards.get(appleId))!.box).toBe(3) // 学习进度不动
    expect((await promptForWeek('writing', 6, db))!.prompt).toContain('Alex')
    expect((await db.prompts.get(oldPrompt))!.week).toBe(0)
    expect((await db.audios.toArray())[0]).toMatchObject({ name: 'Test 3', test: 3, week: 3 })

    // 同一批再传一次：全部跳过
    const again = await analyse(sources, await lib(db), { ...ctx, probe: okProbe })
    expect(summarize(again.items).import).toBe(0)

    await undoBatch(batch.id!, db)
    expect(await db.words.count()).toBe(1)
    expect((await db.words.get(appleId))!.exampleEn).toBe('')
    expect((await db.cards.get(appleId))!.box).toBe(3)
    expect(await db.audios.count()).toBe(0)
    expect(await db.prompts.count()).toBe(1)
    expect((await db.prompts.get(oldPrompt))!.week).toBe(6)
    expect((await db.batches.get(batch.id!))!.undoneAt).toBeTruthy()
  })

  it('有冲突时按选择保留或替换', async () => {
    const db = fresh()
    await db.words.add(w())
    const a = await analyse([{ name: 'x', text: 'word,meaning,week\napple,苹果树,2' }], await lib(db), { ...ctx, probe: okProbe })
    const item = a.items[0] as WordItem
    expect(item.status).toBe('changed')
    expect(item.choice).toBe('keep')
    await applyImport(a.items, ['x'], db)
    expect((await db.words.toArray())[0].meaningZh).toBe('苹果')
    item.choice = 'replace'
    await applyImport([item], ['x'], db)
    expect((await db.words.toArray())[0].meaningZh).toBe('苹果树')
  })

  it('选用题目到某周 / 退回题库', async () => {
    const db = fresh()
    const p = (prompt: string) => db.prompts.add({ ...validatePrompt({ kind: 'speaking', part: 'Part 2', prompt }).data })
    const a = await p('Describe a picture of a busy market for one minute.')
    const b = await p('Describe a picture of a family at the beach for one minute.')
    await assignPrompt(a, 4, db)
    await assignPrompt(b, 4, db)
    expect((await promptForWeek('speaking', 4, db))!.id).toBe(b)
    expect((await db.prompts.get(a))!.week).toBe(0)
    await assignPrompt(b, 0, db)
    expect(await promptForWeek('speaking', 4, db)).toBeNull()
  })

  it('体检：每周够不够用、词库问题、统一主题名', async () => {
    const words = [w(), w({ word: 'pear', meaningZh: '苹果', exampleEn: '' }), w({ word: 'kiwi', meaningZh: '猕猴桃', topic: 'Food', exampleEn: 'Fruit is good.' }), w({ word: 'star', meaningZh: '星星', exampleEn: 'I can see a star.', topic: 'space', week: 9 })]
    const cov = coverage(words, [], [{ ...validatePrompt({ kind: 'writing', part: 'email', prompt: 'Write an email to your friend about food.' }).data, week: 2 }], 8)
    expect(cov[1]).toMatchObject({ week: 2, words: 3, needed: 32, writing: 'custom', speaking: 'default' })
    expect(cov[8]).toMatchObject({ week: 9, words: 1, needed: 20 })
    expect(cov[11].writing).toBe('none')
    const iss = libraryIssues(words)
    expect(iss.noExample.map((x) => x.word)).toEqual(['pear'])
    expect(iss.noCloze.map((x) => x.word)).toEqual(['kiwi'])
    expect(iss.messyTopic.map((x) => x.word)).toEqual(['kiwi'])
    expect(iss.otherTopic.map((x) => x.word)).toEqual(['star'])
    expect(iss.sameMeaning.map(([m]) => m)).toEqual(['苹果'])

    const db = fresh()
    await db.words.bulkAdd(words)
    expect(await normalizeTopics(classifyTopic, db)).toBe(1)
    expect((await db.words.where('word').equals('kiwi').first())!.topic).toBe('food & shopping')
  })
})

describe('内置资料本身能通过校验', () => {
  it('12 周词表和示例题目没有错误', async () => {
    const a = await analyse(
      [
        { name: 'pet-words.csv', text: readFileSync('public/pet-words.csv', 'utf8') },
        { name: 'sample-prompts.csv', text: readFileSync('public/sample-prompts.csv', 'utf8') },
      ],
      { words: [], prompts: [], audioHashes: new Set() },
      { ...ctx, probe: okProbe },
    )
    expect(a.items.filter((i) => i.status === 'invalid')).toEqual([])
    expect(a.items.filter((i) => i.issues.some((x) => x.level === 'warn')).map((i) => i.source + ':' + (i as WordItem | PromptItem).line)).toEqual([])
    expect(a.items.filter((i) => i.kind === 'words')).toHaveLength(384)
    expect(a.items.filter((i) => i.kind === 'prompts').length).toBeGreaterThanOrEqual(12)
  })
})

describe('检查页里修改后重新比对', () => {
  it('修好错误行、改周次、手动取消勾选都会被保留', async () => {
    const { reanalyseWords } = await import('./words')
    const a = await analyse([{ name: 'x', text: 'word,meaning,week\nzebra,,5\nlion,狮子,5' }], { words: [], prompts: [], audioHashes: new Set() }, { ...ctx, probe: okProbe })
    let items = a.items as WordItem[]
    expect(items.map((i) => i.status)).toEqual(['invalid', 'new'])
    items = items.map((i) => (i.key === items[0].key ? { ...i, raw: { ...i.raw, meaningZh: '斑马' }, edited: true } : i))
    items = items.map((i) => (i.key === items[1].key ? { ...i, raw: { ...i.raw, week: '9' }, userInclude: false } : i))
    items = reanalyseWords(items, [], ctx)
    expect(items.map((i) => [i.status, i.include, i.data.week])).toEqual([['new', true, 5], ['new', false, 9]])
    expect(items[0].edited).toBe(true)
  })
})
