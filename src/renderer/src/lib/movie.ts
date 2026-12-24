// What a timelapse shows and when. Pure, so it can be tested; ../moviePlayer.ts
// reads the videos and draws. The player and the exported video both follow
// the same plan, so what you see is what you share.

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

/** 'auto': a few seconds for a short pose, a minute at most. 'all': every picture, 30 a second. Or seconds. */
export type MovieLength = 'auto' | 'all' | number

export const MOVIE_FPS = 30
const HOLD = 1.5

/** The pictures worth showing: not the ones where only a panel moved. The last one always stays. */
function usable(r: Recording): number[] {
  const list = r.pictures.flatMap((p, i) => (p.still ? [] : [i]))
  return list.length ? list : r.pictures.length ? [r.pictures.length - 1] : []
}

/** `count` of a list, evenly spread, always with the last. */
function spread<T>(list: T[], count: number): T[] {
  if (count >= list.length) return list
  return Array.from({ length: count }, (_, i) => list[Math.ceil(((i + 1) * list.length) / count) - 1])
}

export function planMovie(recordings: Recording[], length: MovieLength): MoviePlan {
  const lists = recordings.map(usable)
  const total = lists.reduce((a, l) => a + l.length, 0)
  if (!total) return { shots: [], seconds: 0 }
  const drawings = new Set(recordings.filter((_, i) => lists[i].length).map((r) => r.drawing)).size
  const hold = typeof length === 'number' ? Math.min(HOLD, (length * 0.3) / drawings) : HOLD
  const natural = total / MOVIE_FPS
  const moving =
    length === 'all' ? natural : length === 'auto' ? Math.min(60, Math.max(natural, Math.min(6, total / 8))) : Math.max(1 / MOVIE_FPS, length - hold * drawings)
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

/** One drawing of a session that has a timelapse. */
export interface DrawingVideos {
  /** Place among the session's poses; none for a free drawing. */
  pose?: number
  label: string
  videos: string[]
}

export function drawingVideos(s: SessionRecord): DrawingVideos[] {
  if (s.plan.mode === 'free') return s.timelapse?.length ? [{ label: 'Free drawing', videos: s.timelapse }] : []
  return s.poses.flatMap((p, pose) =>
    p.timelapse?.length ? [{ pose, label: `Pose ${pose + 1}${p.attempt ? `, try ${p.attempt}` : ''}`, videos: p.timelapse }] : []
  )
}
