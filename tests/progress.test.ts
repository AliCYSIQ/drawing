import { describe, expect, it } from 'vitest'
import { DEFAULT_PLAN, type PoseResult, type SessionRecord } from '../src/shared/types'
import { endedEarly, mistakeTrends, summarize, timeUse, weekly, weekSoFar, weekStart } from '../src/renderer/src/lib/progress'

const pose = (patch: Partial<PoseResult> = {}): PoseResult => ({ imageId: 'a', imagePath: 'a', plannedSeconds: 60, spentMs: 60_000, skipped: false, mistakes: [], redo: false, ...patch })
const session = (id: string, at: number, poses: PoseResult[], patch: Partial<SessionRecord> = {}): SessionRecord => ({
  id,
  startedAt: at,
  endedAt: at,
  activeMs: poses.reduce((a, p) => a + p.spentMs, 0),
  plan: DEFAULT_PLAN,
  poses,
  finished: true,
  reviewed: true,
  pagePhotos: [],
  ...patch
})
// Wednesday 9 Dec 2026, 15:00.
const now = new Date(2026, 11, 9, 15).getTime()
const day = (d: number, h = 12) => new Date(2026, 11, d, h).getTime()

describe('weeks', () => {
  it('weeks start on Sunday', () => {
    expect(new Date(weekStart(now)).getDate()).toBe(6)
  })
  it('adds up minutes, poses and sessions per week, empty weeks included', () => {
    const w = weekly([session('a', day(7), [pose(), pose()]), session('b', day(1), [pose()]), session('old', day(1) - 400 * 86_400_000, [pose()])], now, 3)
    expect(w).toHaveLength(3)
    expect(w[2]).toMatchObject({ minutes: 2, poses: 2, sessions: 1 })
    expect(w[1]).toMatchObject({ minutes: 1, poses: 1, sessions: 1 })
    expect(w[0]).toMatchObject({ minutes: 0, poses: 0, sessions: 0 })
  })
  it('this week so far against the same days last week', () => {
    const r = weekSoFar([session('a', day(7), [pose()]), session('b', day(1), [pose()]), session('late', day(4), [pose()])], now)
    expect(r).toEqual({ thisWeek: 1, lastWeek: 1 }) // Thursday 3 Dec is later in the week than now: not counted
  })
})

describe('time use', () => {
  it('ended early vs skipped', () => {
    expect(endedEarly({ spentMs: 50_000, plannedSeconds: 60 })).toBe(true)
    expect(endedEarly({ spentMs: 1000, plannedSeconds: 60 })).toBe(false)
  })
  it('averages the share of the given time, timed poses only', () => {
    const t = timeUse([pose(), pose({ spentMs: 30_000, skipped: true }), pose({ spentMs: 1000, skipped: true }), pose({ plannedSeconds: 0, spentMs: 500_000 })])
    expect(t.poses).toBe(3)
    expect(t.share).toBeCloseTo((1 + 0.5 + 1 / 60) / 3)
    expect(t).toMatchObject({ endedEarly: 1, skipped: 1 })
    expect(timeUse([]).share).toBeNull()
  })
})

describe('mistake trends', () => {
  it('per 10 reviewed poses, recent against before', () => {
    const list = [
      session('new', day(5), [pose({ mistakes: ['tilt'] }), pose()]),
      session('old', day(5) - 35 * 86_400_000, [pose({ mistakes: ['tilt'] }), pose({ mistakes: ['tilt', 'stiff'] }), pose(), pose()]),
      session('unreviewed', day(5), [pose({ mistakes: ['stiff'] })], { reviewed: false })
    ]
    const t = mistakeTrends(list, now)
    expect(t.recentPoses).toBe(2)
    expect(t.beforePoses).toBe(4)
    expect(t.rows).toEqual([
      { mistake: 'tilt', recent: 5, before: 5 },
      { mistake: 'stiff', recent: 0, before: 2.5 }
    ])
  })
  it('nothing to compare without both periods', () => {
    expect(mistakeTrends([session('new', day(5), [pose({ mistakes: ['tilt'] })])], now).rows).toEqual([])
  })
})

describe('summarize', () => {
  it('gives the figures a comparison shows', () => {
    const s = summarize(session('s', day(5), [pose({ mistakes: ['tilt', 'stiff'], marks: { k: [[{ x: 0, y: 0 }]] } }), pose({ imageId: 'b', spentMs: 30_000, skipped: true, mistakes: ['tilt'] }), pose({ spentMs: 0 })]))
    expect(s).toMatchObject({ poses: 2, references: 2, avgPoseMs: 45_000, mistakes: 3, topMistakes: ['tilt', 'stiff'], marked: 1 })
    expect(s.time.share).toBeCloseTo(0.75)
  })
})
