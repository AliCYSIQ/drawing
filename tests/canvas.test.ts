import { describe, expect, it } from 'vitest'
import { boxToCrop, canvasInPicture, findCut, paperInArea, paperInWindow, pointInPicture, type Box } from '../src/shared/canvas'

type Rgb = [number, number, number]
const GREY: Rgb = [38, 38, 41]
const PANEL: Rgb = [26, 27, 26]
const WHITE: Rgb = [254, 254, 254]

/** A picture to paint rectangles and lines on (BGRA, like Electron's bitmaps). */
function picture(width: number, height: number, fill: Rgb) {
  const px = new Uint8Array(width * height * 4)
  const dot = (x: number, y: number, c: Rgb) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    px.set([c[2], c[1], c[0], 255], (y * width + x) * 4)
  }
  const rect = (b: Box, c: Rgb) => {
    for (let y = b.y; y < b.y + b.height; y++) for (let x = b.x; x < b.x + b.width; x++) dot(x, y, c)
  }
  rect({ x: 0, y: 0, width, height }, fill)
  const line = (x0: number, y0: number, x1: number, y1: number, c: Rgb = [0, 0, 0]) => {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))
    for (let i = 0; i <= n; i++) for (let t = 0; t < 3; t++) dot(Math.round(x0 + ((x1 - x0) * i) / n) + t, Math.round(y0 + ((y1 - y0) * i) / n), c)
  }
  return { px, width, height, rect, line, dot }
}

/** Every side within a couple of pixels. */
function close(a: Box | undefined | null, b: Box, off = 3) {
  expect(a).toBeTruthy()
  for (const k of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(a![k] - b[k]), `${k}: ${a![k]} is not ${b[k]}`).toBeLessThanOrEqual(off)
}

/** A drawing app: panels left and right, the canvas area between, paper with a drawing on it. */
function app(left: number, rightPanel: number, paper: Box, paperColour: Rgb = WHITE) {
  const p = picture(1200, 800, PANEL)
  const area = { x: left, y: 60, width: 1200 - left - rightPanel, height: 720 }
  p.rect(area, GREY)
  const x1 = Math.min(paper.x + paper.width, area.x + area.width)
  p.rect({ ...paper, width: x1 - paper.x }, paperColour)
  p.line(paper.x + 40, paper.y + 60, paper.x + 300, paper.y + 300)
  p.line(paper.x + 300, paper.y + 300, paper.x + 120, paper.y + 380)
  return { ...p, area }
}

describe('the paper inside the canvas area', () => {
  it('is found with panels open and closed, wherever it ends up', () => {
    const open = app(300, 200, { x: 340, y: 120, width: 600, height: 500 })
    close(paperInArea(open.px, 1200, open.area)?.box, { x: 340, y: 120, width: 600, height: 500 })
    const closed = app(40, 200, { x: 120, y: 120, width: 820, height: 500 })
    const r = paperInArea(closed.px, 1200, closed.area)
    close(r?.box, { x: 120, y: 120, width: 820, height: 500 })
    expect(r?.offScreen).toBe(false)
  })

  it('floating controls half over the paper, half over the grey, do not widen it', () => {
    const p = app(40, 200, { x: 120, y: 120, width: 820, height: 500 })
    for (const y of [480, 530, 580]) p.rect({ x: 60, y, width: 180, height: 40 }, PANEL)
    p.rect({ x: 400, y: 628, width: 300, height: 40 }, PANEL)
    close(paperInArea(p.px, 1200, p.area)?.box, { x: 120, y: 120, width: 820, height: 500 })
  })

  it('is found when the whole paper is painted over', () => {
    const p = app(40, 200, { x: 120, y: 120, width: 820, height: 500 }, [120, 40, 60])
    p.rect({ x: 120, y: 120, width: 400, height: 500 }, [30, 90, 160])
    p.rect({ x: 500, y: 300, width: 300, height: 200 }, [10, 10, 12])
    close(paperInArea(p.px, 1200, p.area)?.box, { x: 120, y: 120, width: 820, height: 500 })
  })

  it('says so when the paper goes on behind a panel', () => {
    const p = app(40, 200, { x: 120, y: 120, width: 2000, height: 500 })
    const r = paperInArea(p.px, 1200, p.area)
    expect(r?.offScreen).toBe(true)
    close(r?.box, { x: 120, y: 120, width: 880, height: 500 })
  })

  it('says so when the paper covers the whole area', () => {
    const p = app(40, 200, { x: 40, y: 60, width: 960, height: 720 })
    expect(paperInArea(p.px, 1200, p.area)).toEqual({ box: p.area, offScreen: true })
  })

  it('a scroll bar along the area is not paper', () => {
    const p = app(40, 200, { x: 120, y: 120, width: 820, height: 500 })
    p.rect({ x: 988, y: 60, width: 12, height: 720 }, [75, 75, 75])
    p.rect({ x: 40, y: 768, width: 960, height: 12 }, [75, 75, 75])
    close(paperInArea(p.px, 1200, p.area)?.box, { x: 120, y: 120, width: 820, height: 500 })
  })

  it('a turned canvas is not cut: its corners would go', () => {
    const p = picture(1200, 800, GREY)
    for (let y = 0; y < 800; y++) for (let x = 0; x < 1200; x++) if (Math.abs(x - 600) + Math.abs(y - 400) < 320) p.dot(x, y, WHITE)
    expect(paperInArea(p.px, 1200, { x: 0, y: 0, width: 1200, height: 800 })).toBeNull()
  })

  it('a dark shape drawn on paper that fills the view is not taken for the paper', () => {
    const p = app(40, 200, { x: 40, y: 60, width: 960, height: 720 })
    p.rect({ x: 300, y: 200, width: 400, height: 300 }, [20, 20, 20])
    expect(paperInArea(p.px, 1200, p.area)?.box).toEqual(p.area)
  })

  it('an empty app (no document) gives nothing', () => {
    const p = picture(600, 400, GREY)
    expect(paperInArea(p.px, 600, { x: 0, y: 0, width: 600, height: 400 })).toBeNull()
  })
})

describe('the paper in a whole window (apps that are not known)', () => {
  it('is found between the panels, also when it touches one', () => {
    const p = app(300, 200, { x: 340, y: 120, width: 900, height: 500 })
    expect(paperInWindow(p.px, 1200, 800)?.how).toBe('paper')
    close(paperInWindow(p.px, 1200, 800)?.box, { x: 340, y: 120, width: 660, height: 500 })
  })

  it('a small sheet: the grey around it is not taken for the paper', () => {
    const p = app(300, 200, { x: 330, y: 100, width: 340, height: 320 })
    const found = findCut(p.px, 1200, 800, null)
    expect(found.how).toBe('paper')
    close(found.box, { x: 330, y: 100, width: 340, height: 320 })
  })

  it('painted over: not clear, so the whole window is kept', () => {
    const p = app(300, 200, { x: 340, y: 120, width: 600, height: 500 }, [90, 60, 40])
    for (let y = 120; y < 620; y++) for (let x = 340; x < 940; x++) p.dot(x, y, [(x * 7) % 256, (y * 5) % 256, (x + y) % 256])
    expect(paperInWindow(p.px, 1200, 800)).toBeNull()
    expect(findCut(p.px, 1200, 800, null)).toEqual({ box: { x: 0, y: 0, width: 1200, height: 800 }, how: 'window', offScreen: false })
  })

  it('a window that is all one colour has no paper to cut to', () => {
    const p = picture(600, 400, WHITE)
    expect(findCut(p.px, 600, 400, null).how).toBe('window')
  })

  it('a dark rectangle drawn on a white sheet is not the paper', () => {
    const p = picture(600, 400, WHITE)
    p.rect({ x: 150, y: 100, width: 300, height: 200 }, [20, 20, 20])
    expect(findCut(p.px, 600, 400, null).how).toBe('window')
  })
})

it('unsure inside a known area keeps the whole area, not the window', () => {
  const p = picture(600, 400, GREY)
  const area = { x: 100, y: 50, width: 400, height: 300 }
  expect(findCut(p.px, 600, 400, area)).toEqual({ box: area, how: 'area', offScreen: false })
})

describe('the canvas area in the picture', () => {
  // A 900 × 600 window at (200, 200): an invisible border of 8 left, right and below, a title bar of 31.
  const info = {
    window: { x: 200, y: 200, width: 900, height: 600 },
    frame: { x: 207, y: 200, width: 886, height: 593 },
    client: { x: 208, y: 231, width: 884, height: 561 },
    canvas: { x: 308, y: 307, width: 600, height: 400 }
  }
  const asked = { width: 900, height: 600 }

  it('a picture of the whole window', () => {
    expect(canvasInPicture(info, 900, 600, asked)).toEqual({ x: 108, y: 107, width: 600, height: 400 })
  })

  it('a picture of only the inside, scaled to the asked size', () => {
    const k = 900 / 884
    close(canvasInPicture(info, 900, Math.floor(561 * k), asked), { x: 100 * k, y: 76 * k, width: 600 * k, height: 400 * k }, 1)
  })

  it('a picture of some other shape is not trusted', () => {
    expect(canvasInPicture(info, 900, 520, asked)).toBeNull()
  })

  it('stays inside the picture, and is nothing without a canvas', () => {
    expect(canvasInPicture({ ...info, canvas: { x: 150, y: 150, width: 2000, height: 2000 } }, 900, 600, asked)).toEqual({ x: 0, y: 0, width: 900, height: 600 })
    expect(canvasInPicture({ ...info, canvas: undefined }, 900, 600, asked)).toBeNull()
  })
})

it('a box as shares of its picture', () => {
  expect(boxToCrop({ x: 100, y: 50, width: 200, height: 100 }, 400, 200)).toEqual({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 })
})

describe('pointInPicture', () => {
  const info = { window: { x: 92, y: 100, width: 416, height: 308 }, frame: { x: 100, y: 100, width: 400, height: 300 }, client: { x: 101, y: 130, width: 398, height: 269 } }
  it('is measured from what the picture shows', () => {
    expect(pointInPicture({ x: 300, y: 250 }, info, 400, 300)).toEqual({ x: 0.5, y: 0.5 })
    expect(pointInPicture({ x: 300, y: 250 }, info, 200, 150)).toEqual({ x: 0.5, y: 0.5 })
  })
  it('null outside the window, or when the picture fits nothing', () => {
    expect(pointInPicture({ x: 50, y: 250 }, info, 400, 300)).toBeNull()
    expect(pointInPicture({ x: 300, y: 250 }, info, 400, 100)).toBeNull()
  })
})
