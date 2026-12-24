// Timelapse: the rules, kept pure so they can be tested.
//
// While you draw, a hidden page (src/renderer/recorder) takes a picture of the
// chosen window every few seconds and adds it to a video right away:
//   captures/<session>/timelapse-001.mp4     the window, one picture after another
//   captures/<session>/timelapse-001.jsonl   first a line about the video, then
//                                            one line per picture
// Nothing is cut or added to the video. Where the canvas was in each picture
// is a line in the .jsonl, and the reference is known from the pose, so the
// look (canvas only, reference beside it, …) is chosen afterwards.

import type { CutHow } from './canvas'
import type { Crop } from './capture'

/** Pictures per second when the recording is played as it is. */
export const TIMELAPSE_FPS = 30

/** The longest side stays within this; 'window' keeps the window's own size. */
export type TimelapseSize = 'window' | '1080p' | '720p'

export interface TimelapseSettings {
  on: boolean
  /** Seconds between pictures; 'auto' goes by the length of the pose. */
  every: number | 'auto'
  size: TimelapseSize
}

export const DEFAULT_TIMELAPSE: TimelapseSettings = { on: false, every: 'auto', size: 'window' }

/** What one recording is asked to do. */
export interface TimelapseOptions {
  /** Seconds between pictures. */
  every: number
  size: TimelapseSize
}

/** The first line of the .jsonl. */
export interface TimelapseHead {
  v: 1
  width: number
  height: number
  fps: number
  every: number
  /** Video pixels per pixel of the window. */
  scale?: number
  startedAt: number
}

/** One picture of the video, in order. */
export interface TimelapsePicture {
  /** Drawing time (ms, pauses not counted) when it was taken. */
  t: number
  /** Where the canvas is in the picture; none = the whole picture. */
  crop?: Crop
  how?: CutHow
  /** Part of the paper was off screen (zoomed in). */
  off?: true
  /** Only something outside the canvas changed (a panel). */
  still?: true
  /**
   * Where the mouse pointer was, as shares (0–1) of the video. Windows puts it
   * in the pictures of other apps' windows, and Electron can't turn that off,
   * so its place is kept for painting it out afterwards.
   */
  mouse?: [number, number]
}

/** What came of a recording. */
export interface TimelapseResult {
  pictures: number
  error?: string
}

const MIN_EVERY = 0.5
const MAX_EVERY = 60

/** Seconds between pictures. Auto: about 240 pictures for a timed pose, one a second when there is no timer. */
export function pictureEvery(every: number | 'auto', poseSeconds: number): number {
  if (every !== 'auto' && Number.isFinite(every)) return Math.min(MAX_EVERY, Math.max(MIN_EVERY, every))
  return poseSeconds > 0 ? Math.min(5, Math.max(MIN_EVERY, poseSeconds / 240)) : 1
}

/** How often the window's stream is asked for a new picture: a little ahead of the pictures taken, so they aren't old. */
export function streamRate(every: number): number {
  return Math.min(4, Math.max(1, Math.ceil(2 / every)))
}

const LONGEST: Record<TimelapseSize, number> = { window: 3840, '1080p': 1920, '720p': 1280 }

/** The video's size for a window: never bigger than the window, and even numbers (H.264 needs them). */
export function videoSize(width: number, height: number, size: TimelapseSize): { width: number; height: number } {
  const k = Math.min(1, LONGEST[size] / Math.max(width, height))
  const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2)
  return { width: even(width), height: even(height) }
}

/** Where a picture goes in the video: all of it, centred (the window can be resized while recording). */
export function placeIn(width: number, height: number, video: { width: number; height: number }): { x: number; y: number; width: number; height: number } {
  const k = Math.min(video.width / width, video.height / height)
  const w = Math.min(video.width, Math.round(width * k))
  const h = Math.min(video.height, Math.round(height * k))
  // A pixel or two of rounding isn't worth a border.
  if (video.width - w <= 2 && video.height - h <= 2) return { x: 0, y: 0, ...video }
  return { x: Math.round((video.width - w) / 2), y: Math.round((video.height - h) / 2), width: w, height: h }
}

/** A part of the picture as a part of the video. */
export function cropInVideo(crop: Crop, place: { x: number; y: number; width: number; height: number }, video: { width: number; height: number }): Crop {
  const r = (n: number) => Math.round(n * 1e5) / 1e5
  return {
    x: r((place.x + crop.x * place.width) / video.width),
    y: r((place.y + crop.y * place.height) / video.height),
    width: r((crop.width * place.width) / video.width),
    height: r((crop.height * place.height) / video.height)
  }
}

/**
 * What changed between two pictures of the same size (4 bytes a pixel):
 * nothing, only outside the box, or inside it. Every second pixel is looked
 * at, in a checkerboard, so a thin line can't slip through.
 */
export function whatChanged(
  a: Uint8Array | Uint8ClampedArray,
  b: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  box: { x: number; y: number; width: number; height: number }
): 'nothing' | 'outside' | 'inside' {
  const ENOUGH = 4
  let outside = 0
  let inside = 0
  for (let y = 0; y < height; y++) {
    const inRow = y >= box.y && y < box.y + box.height
    for (let x = y & 1; x < width; x += 2) {
      const o = (y * width + x) * 4
      if (Math.abs(a[o] - b[o]) <= 8 && Math.abs(a[o + 1] - b[o + 1]) <= 8 && Math.abs(a[o + 2] - b[o + 2]) <= 8) continue
      if (inRow && x >= box.x && x < box.x + box.width) {
        if (++inside >= ENOUGH) return 'inside'
      } else outside++
    }
  }
  return outside + inside >= ENOUGH ? 'outside' : 'nothing'
}

/** Read a .jsonl. A line cut off by a crash is left out; null when there is no video described in it. */
export function readTimelapse(text: string): { head: TimelapseHead; pictures: TimelapsePicture[] } | null {
  const lines: unknown[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      lines.push(JSON.parse(line))
    } catch {
      break
    }
  }
  const head = lines[0] as TimelapseHead | undefined
  if (!head || head.v !== 1 || !(head.width > 0) || !(head.height > 0)) return null
  return { head, pictures: lines.slice(1) as TimelapsePicture[] }
}

/** The .jsonl of a video. */
export const picturesFile = (video: string): string => video.replace(/\.mp4$/i, '.jsonl')

/** What the hidden page can ask the main process (src/preload/recorder.ts). */
export interface RecorderBridge {
  onCommand(cb: (command: RecorderCommand) => Promise<TimelapseResult | void>): void
  /** The chosen window now, or why it can't be recorded. */
  source(): Promise<{ id: string } | { error: string }>
  /** Where Windows says the canvas is in it. */
  canvas(id: string): Promise<import('./canvas').CanvasInfo | null>
  /** The mouse pointer, in the same screen pixels as `canvas`. */
  mouse(): Promise<{ x: number; y: number }>
  writeVideo(data: Uint8Array, position: number): Promise<void>
  writeLine(line: TimelapseHead | TimelapsePicture): Promise<void>
  problem(message: string): void
}

export type RecorderCommand =
  | { do: 'begin'; options: TimelapseOptions; follow: boolean; crop?: Crop }
  | { do: 'pause'; paused: boolean }
  | { do: 'end' }
