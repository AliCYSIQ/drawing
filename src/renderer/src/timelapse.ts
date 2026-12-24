// Starts, pauses and ends timelapse recordings as sessions go. It only
// listens: a recording that fails never holds up or changes a session.

import { DEFAULT_TIMELAPSE, pictureEvery } from '@shared/timelapse'
import { wantedRecording, type WantedRecording } from './lib/timelapse'
import { captureTargetOf, useApp } from './store'

let now: (WantedRecording & { path: Promise<string | undefined> }) | null = null
/** The recorder is open and has to be closed when the session ends. */
let open = false
let told = ''

function problem(session: string, message: string): void {
  // Once per session is enough; the session itself goes on.
  if (told === session) return
  told = session
  useApp.getState().notify(`Timelapse: ${message} The session goes on.`)
}

function end(): void {
  if (!now) return
  const { path } = now
  now = null
  void Promise.all([path, window.api.endTimelapse()])
    .then(([p, r]) => {
      if (p && !r.pictures) useApp.getState().dropTimelapse(p)
    })
    .catch(() => {})
}

function follow(): void {
  const state = useApp.getState()
  const target = captureTargetOf(state.settings)
  const setup = { ...DEFAULT_TIMELAPSE, ...state.settings.timelapse }
  const want = setup.on && target ? wantedRecording(state) : null
  if (now && (!want || want.session !== now.session || want.id !== now.id)) end()
  if (want && target && !now) {
    // Paused before it began (a free session that came back after a restart): wait for Resume.
    if (want.paused) return
    open = true
    const path = window.api
      .beginTimelapse(target, want.session, { every: pictureEvery(setup.every, want.seconds), size: setup.size })
      .then((r) => {
        if (r.path) useApp.getState().addTimelapse(want.session, want.slot, r.path)
        else if (r.error) problem(want.session, r.error)
        return r.path
      })
      .catch((err: Error) => {
        problem(want.session, err.message)
        return undefined
      })
    now = { ...want, path }
  } else if (want && now && want.paused !== now.paused) {
    now = { ...now, paused: want.paused }
    void window.api.pauseTimelapse(want.paused)
  }
  if (open && !state.run && !state.free) {
    open = false
    void window.api.closeTimelapse()
  }
}

export function followSessions(): void {
  useApp.subscribe((s, before) => {
    if (s.run !== before.run || s.free !== before.free || s.settings !== before.settings) follow()
  })
  window.api.onTimelapseProblem((message) => {
    if (now) problem(now.session, message)
  })
}
