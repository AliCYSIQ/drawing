import { describe, expect, it } from 'vitest'
import { cropInVideo, pictureEvery, picturesFile, placeIn, readTimelapse, streamRate, videoSize, whatChanged } from '../src/shared/timelapse'
import { wantedRecording } from '../src/renderer/src/lib/timelapse'
import { createEngine, next, pause } from '../src/renderer/src/lib/sessionEngine'
import { createMemory, memoryAdvance } from '../src/renderer/src/lib/memoryEngine'
import { freeRecord, freeStart, freeToggle } from '../src/renderer/src/lib/freeEngine'

describe('how often', () => {
  it('auto goes by the length of the pose', () => {
    expect(pictureEvery('auto', 30)).toBe(0.5)
    expect(pictureEvery('auto', 600)).toBe(2.5)
    expect(pictureEvery('auto', 7200)).toBe(5)
    expect(pictureEvery('auto', 0)).toBe(1)
  })
  it('a chosen time is used, within reason', () => {
    expect(pictureEvery(10, 30)).toBe(10)
    expect(pictureEvery(0.01, 30)).toBe(0.5)
    expect(pictureEvery(NaN, 30)).toBe(0.5)
  })
  it('the stream runs a little ahead, never fast', () => {
    expect(streamRate(0.5)).toBe(4)
    expect(streamRate(2)).toBe(1)
    expect(streamRate(10)).toBe(1)
  })
})

describe('size', () => {
  it('never bigger than the window, always even', () => {
    expect(videoSize(1001, 701, '1080p')).toEqual({ width: 1002, height: 702 })
    expect(videoSize(2560, 1440, '1080p')).toEqual({ width: 1920, height: 1080 })
    expect(videoSize(2560, 1440, 'window')).toEqual({ width: 2560, height: 1440 })
    expect(videoSize(1440, 2560, '720p')).toEqual({ width: 720, height: 1280 })
  })
  it('a resized window still fits whole, and its canvas is found in the video', () => {
    const video = { width: 1000, height: 500 }
    const place = placeIn(500, 500, video)
    expect(place).toEqual({ x: 250, y: 0, width: 500, height: 500 })
    expect(cropInVideo({ x: 0.5, y: 0, width: 0.5, height: 1 }, place, video)).toEqual({ x: 0.5, y: 0, width: 0.25, height: 1 })
    expect(placeIn(1001, 701, { width: 1002, height: 702 })).toEqual({ x: 0, y: 0, width: 1002, height: 702 })
  })
})

describe('what changed', () => {
  const W = 40
  const H = 30
  const paper = { x: 10, y: 5, width: 20, height: 20 }
  const blank = () => new Uint8ClampedArray(W * H * 4).fill(255)
  const line = (x0: number, y0: number, dx: number, dy: number, n: number) => {
    const p = blank()
    for (let i = 0; i < n; i++) p.fill(0, ((y0 + dy * i) * W + x0 + dx * i) * 4, ((y0 + dy * i) * W + x0 + dx * i) * 4 + 3)
    return p
  }
  it('sees one-pixel lines in any direction', () => {
    for (const [x, y, dx, dy] of [[12, 10, 1, 0], [13, 8, 0, 1]]) expect(whatChanged(blank(), line(x, y, dx, dy, 12), W, H, paper)).toBe('inside')
  })
  it('tells a panel from the canvas, and nothing from both', () => {
    expect(whatChanged(blank(), line(1, 5, 0, 1, 20), W, H, paper)).toBe('outside')
    expect(whatChanged(blank(), blank(), W, H, paper)).toBe('nothing')
    expect(whatChanged(blank(), blank().fill(250), W, H, paper)).toBe('nothing')
  })
})

describe('the pictures file', () => {
  const head = { v: 1, width: 10, height: 10, fps: 30, every: 1, startedAt: 5 }
  it('reads what a crash left', () => {
    const r = readTimelapse(`${JSON.stringify(head)}\n{"t":0}\n{"t":1000,"off":true}\n{"t":20`)
    expect(r?.pictures).toEqual([{ t: 0 }, { t: 1000, off: true }])
  })
  it('null when it describes no video', () => {
    expect(readTimelapse('')).toBeNull()
    expect(readTimelapse('{"t":0}\n')).toBeNull()
  })
  it('lies next to the video', () => expect(picturesFile('C:\\a\\timelapse-001.mp4')).toBe('C:\\a\\timelapse-001.jsonl'))
})

describe('what should be recording', () => {
  const slots = [1, 2].map((n) => ({ imageId: `i${n}`, imagePath: `${n}.png`, seconds: 60 }))
  it('poses, not rests; the next pose is another recording', () => {
    const e = createEngine(slots, 5, 0)
    const run = { id: 's', engine: e, results: [] }
    expect(wantedRecording({ run, free: null })).toEqual({ session: 's', id: '0', slot: '0', paused: false, seconds: 60 })
    expect(wantedRecording({ run: { ...run, engine: pause(e, 10) }, free: null })?.paused).toBe(true)
    const rest = next(e, 10).state
    expect(wantedRecording({ run: { ...run, engine: rest }, free: null })).toBeNull()
    expect(wantedRecording({ run: { ...run, engine: next(rest, 20).state }, free: null })?.slot).toBe('1')
  })
  it('memory mode: only while drawing, for the result it will become', () => {
    const memory = createMemory(slots, { studySeconds: 5, drawSeconds: 30, attempts: 2 }, 0)
    const run = { id: 's', engine: createEngine([], 0, 0), memory, results: [{}, {}] as unknown[] }
    expect(wantedRecording({ run, free: null })).toBeNull()
    const draw = memoryAdvance(memory, 10).state
    expect(wantedRecording({ run: { ...run, memory: draw }, free: null })).toMatchObject({ id: '0-1', slot: '2', seconds: 30 })
    expect(wantedRecording({ run: { ...run, memory: memoryAdvance(draw, 20).state }, free: null })).toBeNull()
  })
  it('free drawing, and its videos stay with the session', () => {
    const f = freeStart('f', 0, { capture: false })
    expect(wantedRecording({ run: null, free: f })).toMatchObject({ session: 'f', paused: false, seconds: 0 })
    expect(wantedRecording({ run: null, free: freeToggle(f, 5) })?.paused).toBe(true)
    expect(freeRecord({ ...f, timelapse: ['a.mp4'] }, 9000).timelapse).toEqual(['a.mp4'])
    expect('timelapse' in freeRecord(f, 9000)).toBe(false)
  })
  it('nothing without a session', () => expect(wantedRecording({ run: null, free: null })).toBeNull())
})
