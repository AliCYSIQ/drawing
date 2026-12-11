import { describe, expect, it } from 'vitest'
import { DEFAULT_PLAN, type SessionRecord, type Stroke } from '../src/shared/types'
import { countMarks, decodeStroke, encodeStroke, joinMarks, marksFileName, splitMarks } from '../src/shared/marks'
import { marksOutOfSessions, migrateFiles } from '../src/main/migrate'
import { SessionSaver } from '../src/renderer/src/lib/sessionSaves'

const stroke = (...pts: [number, number][]): Stroke => pts.map(([x, y]) => ({ x, y }))

const session = (id: string, marks?: Record<string, Stroke[]>, note?: string): SessionRecord => ({
  id,
  startedAt: 1,
  endedAt: 2,
  activeMs: 1000,
  plan: DEFAULT_PLAN,
  poses: [
    { imageId: 'a', imagePath: 'a.jpg', plannedSeconds: 30, spentMs: 30_000, skipped: false, mistakes: ['tilt'], redo: false, ...(note ? { note } : {}), ...(marks ? { marks } : {}) },
    { imageId: 'b', imagePath: 'b.jpg', plannedSeconds: 30, spentMs: 30_000, skipped: false, mistakes: [], redo: true }
  ],
  finished: true,
  reviewed: true,
  pagePhotos: []
})

describe('stroke encoding', () => {
  it('keeps points to a ten-thousandth', () => {
    const s = stroke([0.1234, 0.5678], [0.99999, 0.000049])
    expect(decodeStroke(encodeStroke(s))).toEqual(stroke([0.1234, 0.5678], [1, 0]))
  })
  it('drops points that are not numbers', () => {
    expect(encodeStroke([{ x: NaN, y: 1 }, { x: 0.5, y: 0.5 }])).toEqual([5000, 5000])
    expect(decodeStroke('nonsense')).toEqual([])
  })
})

describe('splitMarks and joinMarks', () => {
  const marks = { '@reference': [stroke([0.1, 0.1], [0.2, 0.3])], 'C:\\c\\001.png': [stroke([0.5, 0.5]), stroke([0.6, 0.6], [0.7, 0.7], [0.8, 0.9])], '@overlay:C:\\c\\001.png': [] }
  it('takes marks off the poses and puts them back the same', () => {
    const s = session('s1', marks, 'remember the tilt')
    const { record, file } = splitMarks(s)
    expect(record.poses.some((p) => 'marks' in p)).toBe(false)
    expect(record.poses[0].note).toBe('remember the tilt')
    expect(Object.keys(file!.poses)).toEqual(['0'])
    expect(file!.poses['0']['@overlay:C:\\c\\001.png']).toBeUndefined() // empty lists aren't kept
    const back = joinMarks(record, file)
    expect(back.poses[0].marks).toEqual({ '@reference': marks['@reference'], 'C:\\c\\001.png': marks['C:\\c\\001.png'] })
    expect(countMarks(back)).toEqual(countMarks(s))
    expect(countMarks(s)).toEqual({ strokes: 3, points: 6 })
  })
  it('a session without marks has no file', () => {
    expect(splitMarks(session('s2')).file).toBeNull()
    expect(splitMarks(session('s3', { x: [] })).file).toBeNull()
  })
  it('marks for poses a session no longer has are ignored', () => {
    const back = joinMarks(session('s'), { format: 1, poses: { '7': { x: [[1, 1]] } } })
    expect(back.poses.every((p) => !p.marks)).toBe(true)
  })
  it('file names follow the session id', () => {
    expect(marksFileName('62e1f41f-ed6e-4809')).toBe('62e1f41f-ed6e-4809.json')
  })
})

describe('migration v4 → v5', () => {
  it('moves marks into files, checks them, and leaves everything else as it was', () => {
    const files = {
      settings: { schemaVersion: 4 },
      sessions: [session('a', { '@reference': [stroke([0.1, 0.2], [0.3, 0.4])] }, 'note'), session('b')]
    }
    const out = migrateFiles(files, 4)
    const sessions = out.sessions as SessionRecord[]
    expect(sessions.map((s) => s.id)).toEqual(['a', 'b'])
    expect(sessions[0].poses.some((p) => p.marks)).toBe(false)
    expect(sessions[0].poses[0].note).toBe('note')
    expect(out['marks/a']).toEqual({ format: 1, poses: { '0': { '@reference': [[1000, 2000, 3000, 4000]] } } })
    expect(out['marks/b']).toBeUndefined()
    expect(out.settings).toEqual({ schemaVersion: 5 })
  })
  it('a second run (cut short before) finds nothing left to move', () => {
    const once = marksOutOfSessions({ sessions: [session('a', { k: [stroke([0.1, 0.1])] })] })
    const twice = marksOutOfSessions({ sessions: once.sessions })
    expect(Object.keys(twice).filter((k) => k.startsWith('marks/'))).toEqual([])
  })
  it('leaves odd entries alone', () => {
    const out = marksOutOfSessions({ sessions: [null, 'x', { id: 'n' }] })
    expect(out.sessions).toEqual([null, 'x', { id: 'n' }])
  })
})

describe('SessionSaver', () => {
  it('writes nothing for what was loaded', () => {
    const saver = new SessionSaver()
    const list = [session('a', { k: [stroke([0.1, 0.1])] })]
    saver.prime(list)
    expect(saver.next(list)).toEqual({ sessions: null, marks: [] })
  })
  it('a new stroke writes only that session’s marks file', () => {
    const saver = new SessionSaver()
    const a = session('a', { k: [stroke([0.1, 0.1])] })
    const b = session('b')
    saver.prime([a, b])
    const a2 = { ...a, poses: a.poses.map((p, i) => (i === 0 ? { ...p, marks: { k: [...p.marks!.k, stroke([0.2, 0.2])] } } : p)) }
    const w = saver.next([a2, b])
    expect(w.sessions).toBeNull()
    expect(w.marks).toHaveLength(1)
    expect(w.marks[0][0]).toBe('a')
    expect(w.marks[0][1]!.poses['0'].k).toHaveLength(2)
  })
  it('a note writes sessions.json but no marks', () => {
    const saver = new SessionSaver()
    const a = session('a', { k: [stroke([0.1, 0.1])] })
    saver.prime([a])
    const a2 = { ...a, poses: a.poses.map((p, i) => (i === 1 ? { ...p, note: 'x' } : p)) }
    const w = saver.next([a2])
    expect(w.sessions![0].poses[1].note).toBe('x')
    expect(w.sessions![0].poses[0].marks).toBeUndefined()
    expect(w.marks).toEqual([])
  })
  it('clearing every mark removes the file', () => {
    const saver = new SessionSaver()
    const a = session('a', { k: [stroke([0.1, 0.1])] })
    saver.prime([a])
    const w = saver.next([{ ...a, poses: a.poses.map((p, i) => (i === 0 ? { ...p, marks: { k: [] } } : p)) }])
    expect(w.marks).toEqual([['a', null]])
  })
  it('a new or deleted session rewrites sessions.json', () => {
    const saver = new SessionSaver()
    const a = session('a')
    saver.prime([a])
    expect(saver.next([a, session('b')]).sessions).toHaveLength(2)
    expect(saver.next([a]).sessions).toHaveLength(1)
  })
})
