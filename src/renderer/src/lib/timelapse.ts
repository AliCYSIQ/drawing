// Which drawing a timelapse should be recording right now. Pure: the session
// engines stay as they are, and the recorder follows what they say.

import type { FreeRun } from '@shared/types'
import { freePaused } from './freeEngine'
import type { MemoryState } from './memoryEngine'
import type { EngineState } from './sessionEngine'

export interface WantedRecording {
  session: string
  /** Tells one drawing from the next: another id means another recording. */
  id: string
  /** Where its video goes: the pose's place in the session ('free' for free drawing). */
  slot: string
  paused: boolean
  /** Length of the pose; 0 = no timer. */
  seconds: number
}

interface Running {
  run: { id: string; engine: EngineState; memory?: MemoryState; results: unknown[] } | null
  free: FreeRun | null
}

/** Only while you draw: not while resting, studying a reference, or looking at the reveal. */
export function wantedRecording({ run, free }: Running): WantedRecording | null {
  if (run?.memory) {
    const m = run.memory
    if (m.phase !== 'draw') return null
    // This drawing's result is the next one to be added.
    return { session: run.id, id: `${m.index}-${m.attempt}`, slot: String(run.results.length), paused: m.paused, seconds: m.drawSeconds }
  }
  if (run) {
    const e = run.engine
    if (e.phase !== 'pose') return null
    return { session: run.id, id: String(e.index), slot: String(e.index), paused: e.paused, seconds: e.slots[e.index]?.seconds ?? 0 }
  }
  if (free) return { session: free.id, id: 'free', slot: 'free', paused: freePaused(free), seconds: 0 }
  return null
}
