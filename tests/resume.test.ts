import { describe, expect, it } from 'vitest'
import { DEFAULT_PLAN, type SessionRecord } from '../src/shared/types'
import { createMemory } from '../src/renderer/src/lib/memoryEngine'
import { canResume, lastResumable, remainingPoses, remainingRefs, resumeSlots } from '../src/renderer/src/lib/resume'
import { createEngine, next, stop } from '../src/renderer/src/lib/sessionEngine'

const slot = (id: string, seconds = 30) => ({ imageId: id, imagePath: `C:\\r\\${id}.jpg`, seconds })

describe('remainingPoses', () => {
  it('keeps the poses never reached, not the one being drawn', () => {
    let e = createEngine([slot('a'), slot('b'), slot('c'), slot('d')], 0, 0)
    e = next(e, 5000).state // a drawn 5 s
    e = stop(e, 8000).state // b drawn 3 s, then stopped
    expect(remainingPoses(e).map((r) => r.imageId)).toEqual(['c', 'd'])
  })
  it('keeps the current pose if it got no time at all', () => {
    const e = stop(createEngine([slot('a'), slot('b')], 0, 0), 0).state
    expect(remainingPoses(e).map((r) => r.imageId)).toEqual(['a', 'b'])
  })
  it('keeps each pose its own time, untimed included', () => {
    const e = stop(createEngine([slot('a', 30), slot('b', 0)], 0, 0), 1000).state
    expect(remainingPoses(e)).toEqual([{ imageId: 'b', imagePath: 'C:\\r\\b.jpg', seconds: 0 }])
  })
})

describe('remainingRefs', () => {
  it('memory: later references, and the current one if never drawn', () => {
    const m = { ...createMemory([slot('a'), slot('b'), slot('c')], { studySeconds: 10, drawSeconds: 60, attempts: 2 }, 0), index: 1 }
    expect(remainingRefs(m, new Set(['a'])).map((r) => r.imageId)).toEqual(['b', 'c'])
    expect(remainingRefs(m, new Set(['a', 'b'])).map((r) => r.imageId)).toEqual(['c'])
  })
})

const session = (patch: Partial<SessionRecord>): SessionRecord => ({
  id: 's',
  startedAt: 1,
  endedAt: 2,
  activeMs: 1000,
  plan: DEFAULT_PLAN,
  poses: [],
  finished: false,
  reviewed: false,
  pagePhotos: [],
  remaining: [{ imageId: 'x', imagePath: 'x', seconds: 30 }],
  ...patch
})

describe('canResume', () => {
  it('only stopped sessions with poses left, never challenge levels or free drawing', () => {
    expect(canResume(session({}))).toBe(true)
    expect(canResume(session({ finished: true }))).toBe(false)
    expect(canResume(session({ remaining: [] }))).toBe(false)
    expect(canResume(session({ challenge: { challengeId: 'c', level: 0 } }))).toBe(false)
    expect(canResume(session({ plan: { ...DEFAULT_PLAN, mode: 'free' } }))).toBe(false)
  })
})

describe('lastResumable', () => {
  it('is the newest session, only when it can be resumed', () => {
    expect(lastResumable([session({ id: 'old', startedAt: 1 }), session({ id: 'new', startedAt: 5, finished: true })])).toBeUndefined()
    expect(lastResumable([session({ id: 'old', startedAt: 1, finished: true }), session({ id: 'new', startedAt: 5 })])?.id).toBe('new')
  })
})

describe('resumeSlots', () => {
  it('leaves out references whose file is gone', () => {
    const s = session({ remaining: [{ imageId: 'a', imagePath: 'a', seconds: 30 }, { imageId: 'b', imagePath: 'b', seconds: 30 }] })
    expect(resumeSlots(s, new Set(['a'])).map((r) => r.imageId)).toEqual(['b'])
  })
})
