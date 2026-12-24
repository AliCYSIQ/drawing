import { describe, expect, it } from 'vitest'
import { canvasSize, contain, hasZoomedIn, layoutLook, planMovie, shotAt, type Recording } from '../src/renderer/src/lib/movie'
import type { TimelapsePicture } from '../src/shared/timelapse'

const rec = (n: number, drawing = 0, extra: (i: number) => Partial<TimelapsePicture> = () => ({})): Recording => ({
  video: `v${drawing}.mp4`,
  drawing,
  head: { v: 1, width: 1000, height: 500, fps: 30, every: 1, startedAt: 0 },
  pictures: Array.from({ length: n }, (_, i) => ({ t: i * 1000, ...extra(i) }))
})
const moving = (p: ReturnType<typeof planMovie>) => p.shots.filter((s) => !s.end)

describe('planMovie', () => {
  it('auto: a short pose is slowed down, a long one fits in about a minute', () => {
    const short = planMovie([rec(24)], 'auto')
    expect(short.shots.length).toBe(24)
    expect(short.seconds).toBeCloseTo(3 + 1.5)
    const long = planMovie([rec(9000)], 'auto')
    expect(long.seconds).toBeCloseTo(61.5)
    expect(long.shots.length).toBeLessThanOrEqual(1800)
  })
  it('a chosen length is kept, whatever there is', () => {
    for (const n of [3, 40, 5000]) expect(planMovie([rec(n)], 15).seconds).toBeCloseTo(15)
    expect(planMovie([rec(50, 0), rec(70, 1), rec(2, 2)], 10).seconds).toBeCloseTo(10)
  })
  it('all: every picture, 30 a second', () => {
    const p = planMovie([rec(300)], 'all')
    expect(p.shots.length).toBe(300)
    expect(moving(p)[0].for).toBeCloseTo(1 / 30)
  })
  it('always ends on the finished drawing, held once per drawing', () => {
    const p = planMovie([rec(5000, 0), rec(4000, 0), rec(3000, 1)], 20)
    const ends = p.shots.filter((s) => s.end)
    expect(ends.map((s) => [s.recording, s.picture])).toEqual([[1, 3999], [2, 2999]])
    expect(p.shots.at(-1)).toBe(ends[1])
  })
  it('a session: every drawing stays a moment, and a small one isn’t lost', () => {
    const session = [rec(3, 0), ...Array.from({ length: 19 }, (_, i) => rec(200, i + 1))]
    const p = planMovie(session, 'auto')
    expect(p.seconds).toBeCloseTo(60 + 20 * 0.8)
    expect(new Set(p.shots.map((s) => s.recording)).size).toBe(20)
    expect(planMovie(session, 15).seconds).toBeCloseTo(15)
    expect(planMovie([rec(8, 0), rec(8, 1)], 'auto').seconds).toBeCloseTo(2 + 1.6)
  })
  it('leaves out pictures where only a panel moved', () => {
    expect(planMovie([rec(10, 0, (i) => (i % 2 ? { still: true } : {}))], 'all').shots.map((s) => s.picture)).toEqual([0, 2, 4, 6, 8])
    expect(planMovie([rec(1, 0, () => ({ still: true }))], 'all').shots.length).toBe(1)
  })
  it('nothing recorded: nothing to show', () => expect(planMovie([], 'auto')).toEqual({ shots: [], seconds: 0 }))
})

it('shotAt finds what is on screen', () => {
  const p = planMovie([rec(30)], 'all')
  expect(shotAt(p, 0)).toBe(0)
  expect(shotAt(p, 10 / 30)).toBe(10)
  expect(shotAt(p, 99)).toBe(29)
})

it('the frame is the whole paper, not a zoomed-in part of it', () => {
  const paper = { x: 0.1, y: 0, width: 0.4, height: 0.9 }
  const r = rec(3, 0, (i) => (i === 1 ? { how: 'paper', off: true, crop: { x: 0, y: 0, width: 1, height: 1 } } : { how: 'paper', crop: paper }))
  expect(canvasSize([r])).toEqual({ width: 400, height: 450 })
  expect(canvasSize([rec(2)])).toEqual({ width: 1000, height: 500 })
  expect(contain({ width: 10, height: 20 }, { x: 0, y: 0, width: 100, height: 100 })).toEqual({ x: 25, y: 0, width: 50, height: 100 })
})

describe('looks', () => {
  const tall = { width: 300, height: 400 }
  const wide = { width: 1600, height: 900 }
  const paper = (width: number, height: number): Recording => ({ ...rec(2, 0, () => ({ how: 'paper', crop: { x: 0, y: 0, width: width / 4000, height: height / 4000 } })), head: { v: 1, width: 4000, height: 4000, fps: 30, every: 1, startedAt: 0 } })
  const look = (l: 'beside' | 'corner' | 'canvas' | 'window', r: Recording, refs = [tall], corner: 'top-left' | 'bottom-right' = 'bottom-right') => layoutLook({ look: l, corner }, [r], refs)
  const inside = (l: ReturnType<typeof look>) => {
    for (const a of [l.canvas, ...(l.reference ? [l.reference] : [])]) {
      expect(a.x).toBeGreaterThanOrEqual(0)
      expect(a.y).toBeGreaterThanOrEqual(0)
      expect(a.x + a.width).toBeLessThanOrEqual(l.width + 1.5)
      expect(a.y + a.height).toBeLessThanOrEqual(l.height + 1.5)
    }
    expect(l.width % 2 + l.height % 2).toBe(0)
    expect(Math.max(l.width, l.height)).toBeLessThanOrEqual(1920)
  }
  it('everything fits, in even sizes, whatever the shapes', () => {
    for (const l of ['beside', 'corner', 'canvas', 'window'] as const)
      for (const r of [paper(600, 800), paper(3000, 1500), paper(500, 3000)]) for (const refs of [[], [tall], [wide], [tall, wide]]) inside(look(l, r, refs))
  })
  it('side by side never overlaps, and two wide ones go above each other', () => {
    const a = look('beside', paper(600, 800))
    expect(a.reference!.x + a.reference!.width).toBeLessThan(a.canvas.x)
    const b = look('beside', paper(1600, 900), [wide])
    expect(b.reference!.y + b.reference!.height).toBeLessThan(b.canvas.y)
    expect(b.width / b.height).toBeLessThan(1.3)
  })
  it('in a corner: the video keeps the shape of the canvas', () => {
    const a = look('corner', paper(1200, 900))
    expect(a.width / a.height).toBeCloseTo(4 / 3, 1)
    expect(a.reference!.x).toBeGreaterThan(a.width / 2)
    expect(look('corner', paper(1200, 900), [tall], 'top-left').reference!.x).toBeLessThan(a.width / 4)
  })
  it('no reference: only the canvas', () => {
    const a = look('beside', paper(600, 800), [])
    expect(a.reference).toBeUndefined()
    expect(a.canvas).toMatchObject({ x: 0, y: 0 })
  })
})

describe('zoomed in', () => {
  const r = rec(6, 0, (i) => (i === 2 ? { how: 'paper', off: true } : i === 3 ? { how: 'area' } : { how: 'paper' }))
  it('can be left out', () => {
    expect(hasZoomedIn([r])).toBe(true)
    expect(planMovie([r], 'all', { zoomedIn: true }).shots.map((s) => s.picture)).toEqual([0, 1, 4, 5])
  })
  it('a canvas that is always turned isn’t zoomed in', () => {
    expect(hasZoomedIn([rec(4, 0, () => ({ how: 'area' }))])).toBe(false)
  })
})
