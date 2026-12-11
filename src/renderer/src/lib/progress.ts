// Progress over time, and figures for comparing sessions: practice per week,
// this week against last week, how much of the given time you use, and how
// often each mistake comes up now compared with before. Pure, so it can be tested.
//
// Nothing here scores a drawing: it is all time, counts and your own tags.

import type { PoseResult, SessionRecord } from '@shared/types'

const DAY = 86_400_000

/** Pressing → after drawing a good part of a timed pose ends it early; right away, it skips it. */
export function endedEarly(p: Pick<PoseResult, 'spentMs' | 'plannedSeconds'>): boolean {
  return p.spentMs >= Math.max(3000, p.plannedSeconds * 250)
}

function startOfDay(ts: number): number {
  const d = new Date(ts)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** Start (local midnight) of the week holding `ts`; weeks start on Sunday, like the heatmap. */
export function weekStart(ts: number): number {
  const d = new Date(startOfDay(ts))
  d.setDate(d.getDate() - d.getDay())
  return d.getTime()
}

export interface Week {
  start: number
  minutes: number
  poses: number
  sessions: number
}

/** The last `weeks` weeks up to the one holding `now`, oldest first, empty weeks included. */
export function weekly(sessions: SessionRecord[], now: number, weeks = 12): Week[] {
  const out: Week[] = []
  const last = weekStart(now)
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(last)
    d.setDate(d.getDate() - 7 * i)
    out.push({ start: d.getTime(), minutes: 0, poses: 0, sessions: 0 })
  }
  const index = new Map(out.map((w, i) => [w.start, i]))
  for (const s of sessions) {
    const i = index.get(weekStart(s.startedAt))
    if (i === undefined) continue
    out[i].minutes += s.activeMs / 60_000
    out[i].poses += s.poses.filter((p) => p.spentMs > 0).length
    out[i].sessions++
  }
  return out
}

/** This week so far against the same days of last week (a fair comparison on a Tuesday). */
export function weekSoFar(sessions: SessionRecord[], now: number): { thisWeek: number; lastWeek: number } {
  const start = weekStart(now)
  const elapsed = now - start
  const prevStart = new Date(start)
  prevStart.setDate(prevStart.getDate() - 7)
  let thisWeek = 0
  let lastWeek = 0
  for (const s of sessions) {
    if (s.startedAt >= start && s.startedAt <= now) thisWeek += s.activeMs / 60_000
    else if (s.startedAt >= prevStart.getTime() && s.startedAt < prevStart.getTime() + elapsed) lastWeek += s.activeMs / 60_000
  }
  return { thisWeek, lastWeek }
}

export interface TimeUse {
  /** Timed poses counted. */
  poses: number
  /** Average share of the given time you drew (0–1), or null without timed poses. */
  share: number | null
  endedEarly: number
  skipped: number
}

/** How you use the time poses give you (timed poses only). */
export function timeUse(poses: PoseResult[]): TimeUse {
  let n = 0
  let sum = 0
  let early = 0
  let skipped = 0
  for (const p of poses) {
    if (!p.plannedSeconds || !(p.spentMs > 0)) continue
    n++
    sum += Math.min(1, p.spentMs / (p.plannedSeconds * 1000))
    if (p.skipped) endedEarly(p) ? early++ : skipped++
  }
  return { poses: n, share: n ? sum / n : null, endedEarly: early, skipped }
}

export interface MistakeTrend {
  mistake: string
  /** Times per 10 reviewed poses, recently and in the period before. */
  recent: number
  before: number
}

/**
 * How often each mistake was tagged per 10 reviewed poses: the last `days`
 * days against the `days` before. Only reviewed sessions count (that is
 * where tags are made). Empty when either period has no reviewed poses.
 */
export function mistakeTrends(sessions: SessionRecord[], now: number, days = 30): { rows: MistakeTrend[]; recentPoses: number; beforePoses: number } {
  const cut = startOfDay(now) - (days - 1) * DAY
  const from = cut - days * DAY
  const recent = new Map<string, number>()
  const before = new Map<string, number>()
  let recentPoses = 0
  let beforePoses = 0
  for (const s of sessions) {
    if (!s.reviewed || s.plan.mode === 'free' || s.startedAt < from || s.startedAt > now) continue
    const isRecent = s.startedAt >= cut
    for (const p of s.poses) {
      if (!(p.spentMs > 0)) continue
      if (isRecent) recentPoses++
      else beforePoses++
      const map = isRecent ? recent : before
      for (const m of p.mistakes) map.set(m, (map.get(m) ?? 0) + 1)
    }
  }
  if (!recentPoses || !beforePoses) return { rows: [], recentPoses, beforePoses }
  const names = new Set([...recent.keys(), ...before.keys()])
  const per10 = (n: number, poses: number) => Math.round((n / poses) * 100) / 10
  const rows = [...names]
    .map((mistake) => ({ mistake, recent: per10(recent.get(mistake) ?? 0, recentPoses), before: per10(before.get(mistake) ?? 0, beforePoses) }))
    .sort((a, b) => b.recent - a.recent || b.before - a.before || a.mistake.localeCompare(b.mistake))
  return { rows, recentPoses, beforePoses }
}

export interface SessionSummary {
  id: string
  startedAt: number
  activeMs: number
  poses: number
  /** Different references drawn (memory mode draws one several times). */
  references: number
  avgPoseMs: number | null
  time: TimeUse
  mistakes: number
  /** Most tagged mistakes, most first. */
  topMistakes: string[]
  reviewed: boolean
  finished: boolean
  marked: number
}

/** The figures a session comparison shows. */
export function summarize(s: SessionRecord): SessionSummary {
  const drawn = s.poses.filter((p) => p.spentMs > 0)
  const counts = new Map<string, number>()
  for (const p of drawn) for (const m of p.mistakes) counts.set(m, (counts.get(m) ?? 0) + 1)
  return {
    id: s.id,
    startedAt: s.startedAt,
    activeMs: s.activeMs,
    poses: drawn.length,
    references: new Set(drawn.map((p) => p.imageId)).size,
    avgPoseMs: drawn.length ? drawn.reduce((a, p) => a + p.spentMs, 0) / drawn.length : null,
    time: timeUse(drawn),
    mistakes: [...counts.values()].reduce((a, b) => a + b, 0),
    topMistakes: [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([m]) => m),
    reviewed: s.reviewed,
    finished: s.finished,
    marked: drawn.filter((p) => Object.values(p.marks ?? {}).some((l) => l.length)).length
  }
}
