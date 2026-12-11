import { describe, expect, it } from 'vitest'
import { DEFAULT_PLAN, type PoseResult, type SessionRecord } from '../src/shared/types'
import { ago, attemptsByReference, dueRevisits, earlierAttempts, laterAttempts, upcomingRevisits } from '../src/renderer/src/lib/referenceHistory'

const DAY = 86_400_000
const pose = (imageId: string, patch: Partial<PoseResult> = {}): PoseResult => ({
  imageId,
  imagePath: `${imageId}.jpg`,
  plannedSeconds: 60,
  spentMs: 60_000,
  skipped: false,
  mistakes: [],
  redo: false,
  ...patch
})
const session = (id: string, at: number, poses: PoseResult[], patch: Partial<SessionRecord> = {}): SessionRecord => ({
  id,
  startedAt: at,
  endedAt: at + 1000,
  activeMs: 1000,
  plan: DEFAULT_PLAN,
  poses,
  finished: true,
  reviewed: true,
  pagePhotos: [],
  ...patch
})

const sessions = [
  session('s1', 1 * DAY, [pose('a'), pose('b')]),
  session('s2', 20 * DAY, [pose('a', { spentMs: 30_000 }), pose('c', { spentMs: 0 })]),
  session('free', 21 * DAY, [], { plan: { ...DEFAULT_PLAN, mode: 'free' } }),
  session('s3', 40 * DAY, [pose('a', { attempt: 1 }), pose('a', { attempt: 2 })])
]

describe('attemptsByReference', () => {
  it('lists every drawn attempt at a reference, oldest first', () => {
    const map = attemptsByReference(sessions)
    expect(map.get('a')!.map((x) => `${x.session.id}:${x.index}`)).toEqual(['s1:0', 's2:0', 's3:0', 's3:1'])
    expect(map.get('b')).toHaveLength(1)
    expect(map.has('c')).toBe(false) // never drawn (no time)
  })
})

describe('earlier and later attempts', () => {
  const a = attemptsByReference(sessions).get('a')
  it('earlier ones, in other sessions and earlier in the same one', () => {
    expect(earlierAttempts(a, 's3', 1).map((x) => `${x.session.id}:${x.index}`)).toEqual(['s1:0', 's2:0', 's3:0'])
    expect(earlierAttempts(a, 's1', 0)).toEqual([])
  })
  it('later ones', () => {
    expect(laterAttempts(a, 's2', 0).map((x) => `${x.session.id}:${x.index}`)).toEqual(['s3:0', 's3:1'])
  })
})

describe('revisits', () => {
  it('a reference is due from its day until you draw it again', () => {
    const list = [session('s1', 1 * DAY, [pose('a', { revisitAt: 10 * DAY }), pose('b', { revisitAt: 50 * DAY })])]
    expect(dueRevisits(list, 5 * DAY)).toEqual([])
    expect(dueRevisits(list, 11 * DAY).map((x) => x.pose.imageId)).toEqual(['a'])
    expect(upcomingRevisits(list, 11 * DAY).map((x) => x.pose.imageId)).toEqual(['b'])
    const after = [...list, session('s2', 12 * DAY, [pose('a')])]
    expect(dueRevisits(after, 13 * DAY)).toEqual([])
  })
  it('one per reference, oldest due first', () => {
    const list = [
      session('s1', 1 * DAY, [pose('a', { revisitAt: 9 * DAY }), pose('b', { revisitAt: 3 * DAY })]),
      session('s2', 2 * DAY, [pose('a', { revisitAt: 8 * DAY })])
    ]
    expect(dueRevisits(list, 20 * DAY).map((x) => `${x.session.id}:${x.pose.imageId}`)).toEqual(['s1:b', 's2:a'])
  })
})

describe('ago', () => {
  const now = new Date(2026, 11, 12, 15).getTime()
  it('says it in words', () => {
    expect(ago(now, now)).toBe('today')
    expect(ago(now - DAY, now)).toBe('yesterday')
    expect(ago(now - 5 * DAY, now)).toBe('5 days ago')
    expect(ago(now - 21 * DAY, now)).toBe('3 weeks ago')
    expect(ago(now - 120 * DAY, now)).toBe('4 months ago')
  })
})
