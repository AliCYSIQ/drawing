// "Follow the canvas": where the drawing is in a picture of a window. Pure,
// so it can be tested; src/main/canvasArea.ts asks Windows for the canvas
// area, src/main/capture.ts takes the picture.
//
// The panels of a drawing app open, close and move, so a part of the window
// chosen once goes wrong. Instead, at every capture:
// 1. the app's canvas area (where Windows says it is) leaves out the panels;
// 2. inside it, the paper is what lies on the flat grey around it;
// 3. when the paper isn't clear (turned, no grey around it), the whole
//    canvas area is kept; with no canvas area and no clear paper, the whole
//    window. Unsure always means more of the picture, never less.

import type { Crop } from './capture'

/** A rectangle in pixels. */
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Drawing apps whose canvas area Windows can tell us, by program name:
 * the accessibility id of their canvas, or '' for "the biggest pane".
 * Checked with Moko 1.0.1 and Clip Studio Paint 5.1.2. Any other app, or a
 * version that changed this, falls back to finding the paper in the picture.
 */
export const CANVAS_APPS: Record<string, string> = { moko: 'view', clipstudiopaint: '' }

/** What Windows says about a window, all in the same screen pixels. */
export interface CanvasInfo {
  /** The window with its frame. */
  window: Box
  /** The parts a picture of it can show: with its frame, without the invisible border, or only the inside. */
  frame: Box
  client: Box
  /** The canvas area; none when the app isn't known or didn't say. */
  canvas?: Box
}

/** How the picture was cut: to the paper, the canvas area, or not at all. */
export type CutHow = 'paper' | 'area' | 'window'

export interface Cut {
  box: Box
  how: CutHow
  /** The paper goes on past the edge of the canvas area, so part of it isn't on screen. */
  offScreen: boolean
}

const right = (b: Box) => b.x + b.width
const bottom = (b: Box) => b.y + b.height

/**
 * The part of the screen a window's picture shows. Depending on how a window
 * draws its frame, that is the whole window, the window without its
 * invisible border, or only the inside; the picture's shape tells which.
 * Null when none fits: a wrong guess would cut the drawing.
 */
function shownInPicture(info: CanvasInfo, width: number, height: number, asked: { width: number; height: number }): Box | null {
  const fits = [info.window, info.frame, info.client]
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => {
      const k = Math.min(asked.width / r.width, asked.height / r.height)
      return { r, off: Math.max(Math.abs(r.width * k - width), Math.abs(r.height * k - height)) }
    })
    .sort((a, b) => a.off - b.off)
  const best = fits[0]
  return !best || best.off > 2 ? null : best.r
}

/** The canvas area in pixels of the window's picture. */
export function canvasInPicture(info: CanvasInfo, width: number, height: number, asked: { width: number; height: number }): Box | null {
  const c = info.canvas
  const shown = c && shownInPicture(info, width, height, asked)
  if (!c || !shown) return null
  const kx = width / shown.width
  const ky = height / shown.height
  const x = Math.max(0, Math.round((c.x - shown.x) * kx))
  const y = Math.max(0, Math.round((c.y - shown.y) * ky))
  const box = { x, y, width: Math.min(width, Math.round((right(c) - shown.x) * kx)) - x, height: Math.min(height, Math.round((bottom(c) - shown.y) * ky)) - y }
  return box.width >= 50 && box.height >= 50 ? box : null
}

/** A point of the screen as shares (0–1) of the window's picture; null when it isn't in it. */
export function pointInPicture(p: { x: number; y: number }, info: CanvasInfo, width: number, height: number): { x: number; y: number } | null {
  const shown = shownInPicture(info, width, height, { width, height })
  if (!shown) return null
  const x = (p.x - shown.x) / shown.width
  const y = (p.y - shown.y) / shown.height
  return x >= 0 && x < 1 && y >= 0 && y < 1 ? { x, y } : null
}

type Colour = [number, number, number]

/** A region of a BGRA picture, looked at every `step` pixels. */
interface Grid {
  w: number
  h: number
  step: number
  /** Offset of a cell's pixel in the bitmap. */
  at(x: number, y: number): number
  px: Uint8Array
}

function gridOf(px: Uint8Array, pictureWidth: number, region: Box): Grid {
  const step = region.width * region.height > 1_000_000 ? 2 : 1
  return {
    w: Math.floor(region.width / step),
    h: Math.floor(region.height / step),
    step,
    at: (x, y) => ((region.y + y * step) * pictureWidth + region.x + x * step) * 4,
    px
  }
}

/** The most common colours among some cells, with their share. */
function commonColours(g: Grid, include: (x: number, y: number) => boolean): { colour: Colour; share: number }[] {
  const bins = new Map<number, [number, number, number, number]>()
  let n = 0
  for (let y = 0; y < g.h; y++) {
    for (let x = 0; x < g.w; x++) {
      if (!include(x, y)) continue
      const o = g.at(x, y)
      const [b, gr, r] = [g.px[o], g.px[o + 1], g.px[o + 2]]
      const key = ((b >> 3) << 10) | ((gr >> 3) << 5) | (r >> 3)
      const bin = bins.get(key)
      if (bin) {
        bin[0]++
        bin[1] += b
        bin[2] += gr
        bin[3] += r
      } else bins.set(key, [1, b, gr, r])
      n++
    }
  }
  return [...bins.values()]
    .sort((a, b) => b[0] - a[0])
    .slice(0, 12)
    .map(([k, b, gr, r]) => ({ colour: [b / k, gr / k, r / k] as Colour, share: k / n }))
}

const near = (g: Grid, o: number, c: Colour, tolerance: number) =>
  Math.abs(g.px[o] - c[0]) <= tolerance && Math.abs(g.px[o + 1] - c[1]) <= tolerance && Math.abs(g.px[o + 2] - c[2]) <= tolerance

const light = (c: Colour) => (c[0] + c[1] + c[2]) / 3
/** The grey a drawing app shows around the paper: no real colour, and darker than paper. */
const surroundLike = (c: Colour) => Math.max(...c) - Math.min(...c) <= 24 && light(c) <= 225

/** The biggest connected group of marked cells: 2 in the result. */
function biggestGroup(mask: Uint8Array, w: number, h: number): { cells: Uint8Array; count: number } {
  const label = new Int32Array(w * h)
  const stack = new Int32Array(w * h)
  let best = 0
  let bestCount = 0
  let id = 0
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || label[i]) continue
    id++
    let top = 0
    let count = 0
    stack[top++] = i
    label[i] = id
    while (top) {
      const p = stack[--top]
      const x = p % w
      count++
      if (x > 0 && mask[p - 1] && !label[p - 1]) (label[p - 1] = id), (stack[top++] = p - 1)
      if (x < w - 1 && mask[p + 1] && !label[p + 1]) (label[p + 1] = id), (stack[top++] = p + 1)
      if (p >= w && mask[p - w] && !label[p - w]) (label[p - w] = id), (stack[top++] = p - w)
      if (p < w * (h - 1) && mask[p + w] && !label[p + w]) (label[p + w] = id), (stack[top++] = p + w)
    }
    if (count > bestCount) {
      best = id
      bestCount = count
    }
  }
  const cells = new Uint8Array(w * h)
  if (best) for (let i = 0; i < w * h; i++) if (label[i] === best) cells[i] = 1
  return { cells, count: bestCount }
}

/** Cells x0..x1, y0..y1, ends included. */
interface Span {
  x0: number
  x1: number
  y0: number
  y1: number
}

/** The longest run of lines that are at least half filled, between the given lines. */
function longestRun(from: number, to: number, filled: (i: number) => number): [number, number] | null {
  let best: [number, number] | null = null
  let start = -1
  for (let i = from; i <= to + 1; i++) {
    const on = i <= to && filled(i) >= 0.5
    if (on && start < 0) start = i
    if (!on && start >= 0) {
      if (!best || i - start > best[1] - best[0] + 1) best = [start, i - 1]
      start = -1
    }
  }
  return best
}

/** The share of a line's cells that pass a test. */
function share(from: number, to: number, test: (i: number) => boolean): number {
  let n = 0
  for (let i = from; i <= to; i++) if (test(i)) n++
  return to >= from ? n / (to - from + 1) : 0
}

function toBox(g: Grid, region: Box, s: Span): Box {
  const x = region.x + s.x0 * g.step
  const y = region.y + s.y0 * g.step
  return { x, y, width: Math.min(right(region), region.x + (s.x1 + 1) * g.step) - x, height: Math.min(bottom(region), region.y + (s.y1 + 1) * g.step) - y }
}

/**
 * The paper inside the canvas area: the rectangle that stands out from the
 * flat grey around it, whatever is painted on it. Small controls floating
 * half over the grey don't widen it. Null when it isn't clearly a straight
 * rectangle (a turned canvas), so the whole area is kept.
 */
export function paperInArea(px: Uint8Array, pictureWidth: number, area: Box): { box: Box; offScreen: boolean } | null {
  const g = gridOf(px, pictureWidth, area)
  const { w, h } = g
  if (w < 30 || h < 30) return null
  const edge = Math.max(4, Math.round(Math.min(w, h) * 0.05))
  const ring = commonColours(g, (x, y) => x < edge || y < edge || x >= w - edge || y >= h - edge)
  const around = ring.find((c) => c.share >= 0.04 && surroundLike(c.colour))
  if (!around) {
    // No grey at all, and one light colour along the edges: the paper covers the whole area, and most likely more.
    const sheet = ring[0]
    return sheet && sheet.share >= 0.6 && light(sheet.colour) > 225 ? { box: { ...area }, offScreen: true } : null
  }
  const mask = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!near(g, g.at(x, y), around.colour, 6)) mask[y * w + x] = 1
  const { cells, count } = biggestGroup(mask, w, h)
  if (count < w * h * 0.03) return null

  // Its rectangle: the columns, then the rows, that it fills for at least half.
  const s: Span = { x0: w, x1: 0, y0: h, y1: 0 }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!cells[y * w + x]) continue
      if (x < s.x0) s.x0 = x
      if (x > s.x1) s.x1 = x
      if (y < s.y0) s.y0 = y
      if (y > s.y1) s.y1 = y
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    const cols = longestRun(s.x0, s.x1, (x) => share(s.y0, s.y1, (y) => !!cells[y * w + x]))
    if (!cols) return null
    ;[s.x0, s.x1] = cols
    const rows = longestRun(s.y0, s.y1, (y) => share(s.x0, s.x1, (x) => !!cells[y * w + x]))
    if (!rows) return null
    ;[s.y0, s.y1] = rows
  }
  if ((s.x1 - s.x0 + 1) * (s.y1 - s.y0 + 1) < w * h * 0.03) return null

  // Every side is either at the edge of the area, or straight: paper just inside it, grey just outside.
  const col = (x: number, want: number) => share(s.y0, s.y1, (y) => mask[y * w + x] === want)
  const row = (y: number, want: number) => share(s.x0, s.x1, (x) => mask[y * w + x] === want)
  const sides = [
    { out: s.x0 <= 1, straight: () => col(s.x0 + 1, 1) >= 0.85 && col(s.x0 - 2, 0) >= 0.5 },
    { out: s.x1 >= w - 2, straight: () => col(s.x1 - 1, 1) >= 0.85 && col(s.x1 + 2, 0) >= 0.5 },
    { out: s.y0 <= 1, straight: () => row(s.y0 + 1, 1) >= 0.85 && row(s.y0 - 2, 0) >= 0.5 },
    { out: s.y1 >= h - 2, straight: () => row(s.y1 - 1, 1) >= 0.85 && row(s.y1 + 2, 0) >= 0.5 }
  ]
  if (sides.every((x) => x.out) || !sides.every((x) => x.out || x.straight())) return null
  return { box: toBox(g, area, s), offScreen: sides.some((x) => x.out) }
}

/**
 * The paper in a picture of a whole window, for apps whose canvas area isn't
 * known: a big rectangle of one colour in the middle, on something darker.
 * When most of the middle is the grey around a small sheet, that grey is the
 * canvas area, and the paper is looked for inside it. Null when nothing is
 * clear (a painted-over background): the whole window is kept.
 */
export function paperInWindow(px: Uint8Array, width: number, height: number): { box: Box; how: 'paper' | 'area' } | null {
  const region = { x: 0, y: 0, width, height }
  const g = gridOf(px, width, region)
  const { w, h } = g
  const middle = commonColours(g, (x, y) => x > w * 0.2 && x < w * 0.8 && y > h * 0.2 && y < h * 0.8)
  for (const { colour, share: part } of middle.slice(0, 3)) {
    if (part < 0.15) break
    const mask = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (near(g, g.at(x, y), colour, 8)) mask[y * w + x] = 1
    const { cells, count } = biggestGroup(mask, w, h)
    const s: Span = { x0: w, x1: 0, y0: h, y1: 0 }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!cells[y * w + x]) continue
        if (x < s.x0) s.x0 = x
        if (x > s.x1) s.x1 = x
        if (y < s.y0) s.y0 = y
        if (y > s.y1) s.y1 = y
      }
    }
    const size = (s.x1 - s.x0 + 1) * (s.y1 - s.y0 + 1)
    if (size < w * h * 0.08 || size > w * h * 0.97 || count < size * (surroundLike(colour) ? 0.3 : 0.6)) continue
    const dark = (x: number, y: number) => {
      const o = g.at(x, y)
      return (g.px[o] + g.px[o + 1] + g.px[o + 2]) / 3 <= 225
    }
    const paper = (x: number, y: number) => mask[y * w + x] === 1
    const side = (at: number, end: number, inside: (i: number) => boolean, outside: (i: number) => boolean, from: number, to: number) =>
      share(from, to, inside) >= 0.6 && (at <= 1 || at >= end - 2 || share(from, to, outside) >= 0.5)
    const clear =
      side(s.x0, w, (y) => paper(s.x0 + 1, y), (y) => dark(s.x0 - 2, y), s.y0, s.y1) &&
      side(s.x1, w, (y) => paper(s.x1 - 1, y), (y) => dark(s.x1 + 2, y), s.y0, s.y1) &&
      side(s.y0, h, (x) => paper(x, s.y0 + 1), (x) => dark(x, s.y0 - 2), s.x0, s.x1) &&
      side(s.y1, h, (x) => paper(x, s.y1 - 1), (x) => dark(x, s.y1 + 2), s.x0, s.x1)
    if (!clear) continue
    const box = toBox(g, region, s)
    if (!surroundLike(colour)) return { box, how: 'paper' }
    const inside = paperInArea(px, width, box)
    return inside ? { box: inside.box, how: 'paper' } : { box, how: 'area' }
  }
  return null
}

/** Where to cut a window's picture (BGRA pixels). `area` is the canvas area in it, when known. */
export function findCut(px: Uint8Array, width: number, height: number, area: Box | null): Cut {
  if (area) {
    const paper = paperInArea(px, width, area)
    return paper ? { ...paper, how: 'paper' } : { box: area, how: 'area', offScreen: false }
  }
  const found = paperInWindow(px, width, height)
  return found ? { ...found, offScreen: false } : { box: { x: 0, y: 0, width, height }, how: 'window', offScreen: false }
}

/** A pixel box as shares (0–1) of the picture it is in. */
export function boxToCrop(b: Box, width: number, height: number): Crop {
  return { x: b.x / width, y: b.y / height, width: b.width / width, height: b.height / height }
}

export const OFF_SCREEN_NOTE = 'Part of your paper is off screen, so it isn’t in the picture. Fit the paper to the window before the time ends.'

/** What a capture shows, in words. */
export function describeCut(how: CutHow): string {
  if (how === 'paper') return 'Found your paper and cut the picture to it.'
  if (how === 'area') return 'The edges of the paper weren’t clear, so the whole canvas area is kept.'
  return 'The canvas wasn’t clear in this window, so all of it is kept. You can cut it in review.'
}
