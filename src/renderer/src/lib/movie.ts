// What a timelapse shows and when. Pure, so it can be tested; ../moviePlayer.ts
// reads the videos and draws. The player and the exported video both follow
// the same plan, so what you see is what you share.

import type { Crop } from '@shared/capture'
import type { SessionRecord } from '@shared/types'
import type { TimelapseHead, TimelapsePicture } from '@shared/timelapse'

/** One recorded video, with what was written down about it. */
export interface Recording {
  video: string
  head: TimelapseHead
  pictures: TimelapsePicture[]
  /** Which drawing it belongs to: recordings of the same one play without a stop. */
  drawing: number
}

/** One picture on screen, for a while. */
export interface Shot {
  recording: number
  picture: number
  /** Seconds into the movie. */
  at: number
  for: number
  /** The finished drawing, shown a little longer. */
  end?: true
}

export interface MoviePlan {
  shots: Shot[]
  seconds: number
}

/** 'auto': a few seconds for a short pose, about a minute at most (a session: plus a moment on every finished drawing). 'all': every picture, 30 a second. Or seconds. */
export type MovieLength = 'auto' | 'all' | number

export const MOVIE_FPS = 30
/** How long a finished drawing stays: longer for a single one than for each of a session. */
const HOLD = 1.5
const HOLD_EACH = 0.8

/** Zoomed in: part of the paper was off screen, or no edge of it was seen while other pictures have the whole of it. */
function zoomedIn(r: Recording): (p: TimelapsePicture) => boolean {
  const paper = r.pictures.some((p) => p.how === 'paper' && !p.off)
  return (p) => paper && (!!p.off || p.how === 'area')
}

export const hasZoomedIn = (recordings: Recording[]): boolean => recordings.some((r) => r.pictures.some(zoomedIn(r)))

/** What to leave out of a movie. */
export interface Skip {
  /** Only a panel moved (not when the panels are shown). */
  panels?: boolean
  zoomedIn?: boolean
}

/** The pictures worth showing. There is always at least the last one. */
function usable(r: Recording, skip: Skip): number[] {
  const zoomed = zoomedIn(r)
  const list = r.pictures.flatMap((p, i) => ((skip.panels && p.still) || (skip.zoomedIn && zoomed(p)) ? [] : [i]))
  return list.length ? list : r.pictures.length ? [r.pictures.length - 1] : []
}

/** `count` of a list, evenly spread, always with the last. */
function spread<T>(list: T[], count: number): T[] {
  if (count >= list.length) return list
  return Array.from({ length: count }, (_, i) => list[Math.ceil(((i + 1) * list.length) / count) - 1])
}

export function planMovie(recordings: Recording[], length: MovieLength, skip: Skip = { panels: true }): MoviePlan {
  const lists = recordings.map((r) => usable(r, skip))
  const total = lists.reduce((a, l) => a + l.length, 0)
  if (!total) return { shots: [], seconds: 0 }
  const drawings = new Set(recordings.filter((_, i) => lists[i].length).map((r) => r.drawing)).size
  const longest = drawings > 1 ? HOLD_EACH : HOLD
  const hold = typeof length === 'number' ? Math.min(longest, (length * 0.3) / drawings) : longest
  const natural = total / MOVIE_FPS
  const moving =
    length === 'all' ? natural : length === 'auto' ? Math.min(60, Math.max(natural, Math.min(drawings > 1 ? drawings * 2.5 : 6, total / 8))) : Math.max(1 / MOVIE_FPS, length - hold * drawings)
  // Never more than 30 pictures a second: too many for the time means some are left out, evenly.
  const room = Math.max(1, Math.floor(moving * MOVIE_FPS + 1e-6))
  const chosen = total <= room ? lists : lists.map((l) => (l.length ? spread(l, Math.max(1, Math.round((room * l.length) / total))) : l))
  const each = moving / chosen.reduce((a, l) => a + l.length, 0)

  const shots: Shot[] = []
  let at = 0
  chosen.forEach((list, recording) => {
    list.forEach((picture, k) => {
      const next = recordings.findIndex((r, j) => j > recording && lists[j].length > 0 && r.drawing === recordings[recording].drawing)
      const end = k === list.length - 1 && next < 0
      const time = each + (end ? hold : 0)
      shots.push({ recording, picture, at, for: time, ...(end ? { end: true as const } : {}) })
      at += time
    })
  })
  return { shots, seconds: at }
}

/** Which shot is on screen at a time. */
export function shotAt(plan: MoviePlan, seconds: number): number {
  let lo = 0
  let hi = plan.shots.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (plan.shots[mid].at <= seconds + 1e-6) lo = mid
    else hi = mid - 1
  }
  return lo
}

export interface Area {
  x: number
  y: number
  width: number
  height: number
}

/** Where the canvas is in a picture, in pixels of the video. */
export function canvasIn(r: Recording, picture: number): Area {
  const { width, height } = r.head
  const c = r.pictures[picture]?.crop
  return c ? { x: c.x * width, y: c.y * height, width: c.width * width, height: c.height * height } : { x: 0, y: 0, width, height }
}

/** The size the canvas is shown at: the biggest the whole paper was, so zooming and panels don't change the frame. */
export function canvasSize(recordings: Recording[]): { width: number; height: number } {
  let best = { width: 0, height: 0 }
  for (const wholePaper of [true, false]) {
    for (const r of recordings) {
      r.pictures.forEach((p, i) => {
        if (wholePaper && (p.how !== 'paper' || p.off)) return
        const a = canvasIn(r, i)
        if (a.width * a.height > best.width * best.height) best = { width: a.width, height: a.height }
      })
    }
    if (best.width) break
  }
  return best.width ? best : { width: 16, height: 9 }
}

/** All of `size` inside `area`, centred. */
export function contain(size: { width: number; height: number }, area: Area): Area {
  const k = Math.min(area.width / size.width, area.height / size.height)
  const width = size.width * k
  const height = size.height * k
  return { x: area.x + (area.width - width) / 2, y: area.y + (area.height - height) / 2, width, height }
}

export function sameCrop(a: Crop | undefined, b: Crop | undefined): boolean {
  if (!a || !b) return a === b
  return (['x', 'y', 'width', 'height'] as const).every((k) => Math.abs(a[k] - b[k]) < 0.002)
}

/** How a timelapse looks. The window look shows the panels too, with the reference beside it. */
export type Look = 'beside' | 'corner' | 'canvas' | 'window'
export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

/** Your choices for watching and sharing; the last ones are remembered. */
export interface MovieSetup {
  look: Look
  corner: Corner
  length: MovieLength
  skipZoomedIn: boolean
}

export const DEFAULT_MOVIE: MovieSetup = { look: 'beside', corner: 'top-right', length: 'auto', skipZoomedIn: false }

export interface LookLayout {
  width: number
  height: number
  canvas: Area
  reference?: Area
  /** The whole window instead of the canvas in it. */
  whole?: boolean
  /** The reference lies over the drawing, in this corner. */
  framed?: boolean
  corner?: Corner
}

const LONGEST_SIDE = 1920
const SHORTEST_SIDE = 720

/**
 * Where everything goes. `references`: the sizes of the ones shown; one
 * place fits them all, so the picture doesn't jump from pose to pose.
 */
export function layoutLook(setup: Pick<MovieSetup, 'look' | 'corner'>, recordings: Recording[], references: { width: number; height: number }[]): LookLayout {
  const whole = setup.look === 'window'
  const shown = whole
    ? recordings.reduce((a, r) => (r.head.width * r.head.height > a.width * a.height ? r.head : a), { width: 16, height: 9 } as { width: number; height: number })
    : canvasSize(recordings)
  // A small canvas is shown bigger, up to twice, so the video isn't tiny.
  const up = Math.min(2, Math.max(1, SHORTEST_SIDE / Math.min(shown.width, shown.height)))
  const w = shown.width * up
  const h = shown.height * up
  const gap = Math.min(w, h) * 0.025
  const widest = Math.max(0, ...references.map((r) => r.width / r.height))
  const tallest = Math.max(0, ...references.map((r) => r.height / r.width))

  let width = w
  let height = h
  let canvas: Area = { x: 0, y: 0, width: w, height: h }
  let reference: Area | undefined
  if (references.length && (setup.look === 'beside' || whole)) {
    if (w / h > 1.2 && widest > 1.2 && !whole) {
      // Both wide: one above the other, or the video would be a thin strip.
      const tall = Math.min(h, w * tallest)
      reference = { x: gap, y: gap, width: w, height: tall }
      canvas = { x: gap, y: tall + gap * 2, width: w, height: h }
      width = w + gap * 2
      height = tall + h + gap * 3
    } else {
      const wide = Math.min(h * widest, w * (whole ? 0.5 : 1))
      reference = { x: gap, y: gap, width: wide, height: h }
      canvas = { x: wide + gap * 2, y: gap, width: w, height: h }
      width = wide + w + gap * 3
      height = h + gap * 2
    }
  } else if (references.length && setup.look === 'corner') {
    const side = Math.min(w, h) * 0.38
    const area = { width: Math.min(side, side * Math.max(1, widest)), height: side }
    reference = {
      x: setup.corner.endsWith('left') ? gap : w - gap - area.width,
      y: setup.corner.startsWith('top') ? gap : h - gap - area.height,
      ...area
    }
  }
  const k = Math.min(1, LONGEST_SIDE / Math.max(width, height))
  const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2)
  const scaled = (a: Area): Area => ({ x: a.x * k, y: a.y * k, width: a.width * k, height: a.height * k })
  return {
    width: even(width),
    height: even(height),
    canvas: scaled(canvas),
    ...(reference ? { reference: scaled(reference) } : {}),
    ...(whole ? { whole } : {}),
    ...(reference && setup.look === 'corner' ? { framed: true, corner: setup.corner } : {})
  }
}

/** One drawing of a session that has a timelapse. */
export interface Drawing {
  /** Place among the session's poses; none for a free drawing. */
  pose?: number
  label: string
  videos: string[]
  /** What was drawn; none for a free drawing. */
  reference?: { path: string; fallback?: string }
  /** Drawn from memory: the reference shows only at the end. */
  reveal?: boolean
}

export function drawingVideos(s: SessionRecord): Drawing[] {
  if (s.plan.mode === 'free') return s.timelapse?.length ? [{ label: 'Free drawing', videos: s.timelapse }] : []
  return s.poses.flatMap((p, pose) =>
    p.timelapse?.length
      ? [
          {
            pose,
            label: `Pose ${pose + 1}${p.attempt ? `, try ${p.attempt}` : ''}`,
            videos: p.timelapse,
            reference: { path: p.imagePath, ...(p.keptPath ? { fallback: p.keptPath } : {}) },
            ...(p.attempt ? { reveal: true } : {})
          }
        ]
      : []
  )
}
