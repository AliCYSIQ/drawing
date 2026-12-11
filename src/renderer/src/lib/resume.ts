// Resuming a session that was stopped early: which poses it never reached,
// and which session can be picked up again. Pure, so it can be tested.

import type { RemainingPose, SessionRecord } from '@shared/types'
import type { MemoryState } from './memoryEngine'
import type { EngineState, Slot } from './sessionEngine'

function toRemaining(s: Slot): RemainingPose {
  return { imageId: s.imageId, imagePath: s.imagePath, seconds: s.seconds, ...(s.restAfter !== undefined ? { restAfter: s.restAfter } : {}) }
}

/** Timed and relaxed sessions: the poses from the current one on that got no drawing time at all. */
export function remainingPoses(e: EngineState): RemainingPose[] {
  return e.slots.filter((_, i) => i >= e.index && !(e.spent[i] > 0)).map(toRemaining)
}

/** Memory mode: the references after the current one, and the current one if it was never drawn. */
export function remainingRefs(m: MemoryState, drawnImageIds: Set<string>): RemainingPose[] {
  return m.refs
    .filter((r, i) => i > m.index || (i === m.index && !drawnImageIds.has(r.imageId)))
    .map((r) => toRemaining({ ...r, seconds: m.drawSeconds }))
}

/** A stopped session that still has poses to draw. Challenge levels count only when played in one go, so they start over instead. */
export function canResume(s: SessionRecord): boolean {
  return !s.finished && !s.challenge && s.plan.mode !== 'free' && !!s.remaining?.length
}

/** The newest session, if it was stopped early and can be resumed (shown on Practice). */
export function lastResumable(sessions: SessionRecord[]): SessionRecord | undefined {
  let newest: SessionRecord | undefined
  for (const s of sessions) if (!newest || s.startedAt > newest.startedAt) newest = s
  return newest && canResume(newest) ? newest : undefined
}

/** Slots to draw when resuming; references whose file is gone (and has no kept copy) are left out. */
export function resumeSlots(s: SessionRecord, missing: Set<string>): Slot[] {
  return (s.remaining ?? []).filter((r) => !missing.has(r.imageId)).map((r) => ({ ...r }))
}
