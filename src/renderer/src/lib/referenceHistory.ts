// Every attempt at one reference, across all sessions, so a drawing can be
// compared with how you drew the same reference weeks or months before
// ("then and now"), and references can be put aside to revisit later.
//
// References are matched by asset id, which stays when files move. Pure, so
// it can be tested.

import type { PoseResult, SessionRecord } from '@shared/types'

export interface Attempt {
  session: SessionRecord
  /** Index of the pose in its session. */
  index: number
  pose: PoseResult
  /** When it was drawn (its session's start). */
  at: number
}

/** Attempts by reference, oldest first. Free drawing has no references. */
export function attemptsByReference(sessions: SessionRecord[]): Map<string, Attempt[]> {
  const map = new Map<string, Attempt[]>()
  for (const s of sessions) {
    if (s.plan.mode === 'free') continue
    s.poses.forEach((pose, index) => {
      if (!(pose.spentMs > 0)) return
      const list = map.get(pose.imageId) ?? []
      list.push({ session: s, index, pose, at: s.startedAt })
      map.set(pose.imageId, list)
    })
  }
  for (const list of map.values()) list.sort((a, b) => a.at - b.at || a.index - b.index)
  return map
}

/** The attempts at the same reference made before this one (other sessions, or earlier in the same one). */
export function earlierAttempts(all: Attempt[] | undefined, sessionId: string, index: number): Attempt[] {
  if (!all) return []
  const self = all.find((a) => a.session.id === sessionId && a.index === index)
  if (!self) return []
  return all.filter((a) => a !== self && (a.at < self.at || (a.session.id === sessionId && a.index < index)))
}

/** The attempts after this one (you drew it again later). */
export function laterAttempts(all: Attempt[] | undefined, sessionId: string, index: number): Attempt[] {
  if (!all) return []
  const self = all.find((a) => a.session.id === sessionId && a.index === index)
  if (!self) return []
  return all.filter((a) => a !== self && (a.at > self.at || (a.session.id === sessionId && a.index > index)))
}

export const attemptKey = (a: Pick<Attempt, 'index'> & { session: { id: string } }): string => `${a.session.id}:${a.index}`

/** Choices for "revisit later", in days. */
export const REVISIT_DAYS = [7, 14, 30, 90] as const

/**
 * References to draw again: poses marked "revisit later" whose day has come,
 * and that you haven't drawn again since they were marked. One per
 * reference (its newest mark), oldest due first.
 */
export function dueRevisits(sessions: SessionRecord[], now: number, byRef = attemptsByReference(sessions)): Attempt[] {
  const due = new Map<string, Attempt>()
  for (const [imageId, list] of byRef) {
    for (const a of list) {
      const at = a.pose.revisitAt
      if (!at || at > now) continue
      if (laterAttempts(list, a.session.id, a.index).some((b) => b.at > a.at)) continue
      const have = due.get(imageId)
      if (!have || a.at > have.at) due.set(imageId, a)
    }
  }
  return [...due.values()].sort((a, b) => (a.pose.revisitAt ?? 0) - (b.pose.revisitAt ?? 0))
}

/** References marked to revisit whose day hasn't come yet (for a count on Practice). */
export function upcomingRevisits(sessions: SessionRecord[], now: number, byRef = attemptsByReference(sessions)): Attempt[] {
  const out: Attempt[] = []
  for (const list of byRef.values()) {
    for (const a of list) {
      if (!a.pose.revisitAt || a.pose.revisitAt <= now) continue
      if (laterAttempts(list, a.session.id, a.index).some((b) => b.at > a.at)) continue
      out.push(a)
    }
  }
  return out.sort((a, b) => a.pose.revisitAt! - b.pose.revisitAt!)
}

/** How long ago, in words: "today", "3 days ago", "5 weeks ago", "4 months ago". */
export function ago(at: number, now: number): string {
  const days = Math.floor((startOfDay(now) - startOfDay(at)) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${Math.round(days / 7)} weeks ago`
  if (days < 365 * 2) return `${Math.round(days / 30.4)} months ago`
  return `${Math.round(days / 365)} years ago`
}

function startOfDay(ts: number): number {
  const d = new Date(ts)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}
