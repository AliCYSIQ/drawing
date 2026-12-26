// Watching a timelapse and sharing it: the dialog Review and History open,
// and the settings for recording.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SessionRecord } from '@shared/types'
import { DEFAULT_TIMELAPSE, type TimelapseSettings, type TimelapseSize } from '@shared/timelapse'
import {
  DEFAULT_MOVIE,
  drawingVideos,
  hasZoomedIn,
  layoutLook,
  planMovie,
  shotAt,
  type Corner,
  type Drawing,
  type Look,
  type LookLayout,
  type MovieLength,
  type MoviePlan,
  type MovieSetup
} from '../lib/movie'
import type { Movie } from '../moviePlayer'
import { useApp } from '../store'
import { ArrowLeft, ArrowRight, Close, Copy, Pause, Play } from './Icons'
import { Button, IconButton, Segmented, Toggle } from './ui'

/** Shows only when the session (or this pose of it) has a timelapse. */
export function TimelapseButton({ session, pose, className }: { session: SessionRecord; pose?: number; className?: string }) {
  const [open, setOpen] = useState(false)
  const list = drawingVideos(session)
  if (!(pose === undefined ? list.length : list.some((d) => d.pose === pose))) return null
  return (
    <>
      <Button className={className} onClick={() => setOpen(true)}>
        <Play size={15} /> Watch the timelapse
      </Button>
      {open && <TimelapseDialog session={session} pose={pose} onClose={() => setOpen(false)} />}
    </>
  )
}

export function TimelapseDialog({ session, pose, onClose }: { session: SessionRecord; pose?: number; onClose: () => void }) {
  const drawings = useMemo(() => drawingVideos(session), [session])
  const [at, setAt] = useState(() => Math.max(0, drawings.findIndex((d) => d.pose === pose)))
  // From History you want the session, from a pose in Review that pose.
  const [whole, setWhole] = useState(pose === undefined && drawings.length > 1)
  const shown = drawings[Math.min(at, drawings.length - 1)]
  const chosen = useMemo(() => (whole ? drawings : shown ? [shown] : []), [whole, drawings, shown])
  const saved = useApp((s) => s.settings.movie)
  const setup: MovieSetup = useMemo(() => ({ ...DEFAULT_MOVIE, ...saved }), [saved])
  const player = useMovie(chosen, setup)
  // The day as 2026-12-25, so files sort by date.
  const share = useShare(player, `${whole ? 'Session' : (shown?.label ?? 'Timelapse')} ${new Date(session.startedAt).toLocaleDateString('sv')}`)

  useEffect(() => {
    // Review has its own keys (arrows, tags); they rest while this is open.
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation()
      if (e.key === 'Escape') return share.busy ? share.cancel() : onClose()
      if (share.busy || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
      if (e.key === ' ') {
        e.preventDefault()
        player.toggle()
      } else if (whole) return
      else if (e.key === 'ArrowRight') setAt((v) => Math.min(drawings.length - 1, v + 1))
      else if (e.key === 'ArrowLeft') setAt((v) => Math.max(0, v - 1))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose, player, share, whole, drawings.length])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-6"
      role="dialog"
      aria-label="Timelapse"
      onPointerDown={(e) => e.target === e.currentTarget && !share.busy && onClose()}
    >
      <div className="flex max-h-full w-[min(1100px,100%)] flex-col overflow-hidden rounded-lg bg-surface shadow-[0_12px_40px_rgba(0,0,0,0.4)] ring-1 ring-line">
        <div className="flex shrink-0 items-center gap-2 px-5 py-3">
          <h2 className="mr-auto text-[17px] font-semibold">Timelapse</h2>
          {drawings.length > 1 && (
            <fieldset disabled={share.busy} className="contents">
              <Segmented<'whole' | 'one'>
                label="How much"
                value={whole ? 'whole' : 'one'}
                onChange={(v) => {
                  // Going to one drawing: the one on screen.
                  if (v === 'one' && player.drawing !== undefined) setAt(player.drawing)
                  setWhole(v === 'whole')
                }}
                options={[
                  { value: 'whole', label: 'Whole session' },
                  { value: 'one', label: 'One drawing' }
                ]}
              />
            </fieldset>
          )}
          {drawings.length > 1 && whole && <span className="tnum min-w-28 text-center text-muted">{drawings[player.drawing ?? 0]?.label}</span>}
          {drawings.length > 1 && !whole && (
            <>
              <IconButton label="Previous drawing (←)" disabled={at <= 0 || share.busy} className="disabled:opacity-40" onClick={() => setAt(at - 1)}>
                <ArrowLeft size={18} />
              </IconButton>
              <span className="tnum min-w-20 text-center text-muted">{shown?.label}</span>
              <IconButton label="Next drawing (→)" disabled={at >= drawings.length - 1 || share.busy} className="disabled:opacity-40" onClick={() => setAt(at + 1)}>
                <ArrowRight size={18} />
              </IconButton>
            </>
          )}
          <IconButton label="Close (Esc)" onClick={onClose}>
            <Close size={16} />
          </IconButton>
        </div>
        <Screen player={player} busy={share.busy} />
        <Choices player={player} setup={setup} busy={share.busy} />
        <ShareBar share={share} ready={!!player.plan?.shots.length} />
      </div>
    </div>
  )
}

interface Player {
  canvas: React.RefObject<HTMLCanvasElement | null>
  /** Null while opening. */
  movie: Movie | null
  plan: MoviePlan | null
  layout: LookLayout
  error: string | null
  playing: boolean
  time: number
  /** Which of the drawings is on screen. */
  drawing?: number
  toggle(): void
  pause(): void
  seek(seconds: number): void
}

const NOTHING: LookLayout = { width: 16, height: 9, canvas: { x: 0, y: 0, width: 16, height: 9 } }

/** Opens the videos and plays them on a canvas, from the start. */
function useMovie(drawings: Drawing[], { look, corner, length, skipZoomedIn }: MovieSetup): Player {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [movie, setMovie] = useState<Movie | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const clock = useRef(0)

  useEffect(() => {
    let here = true
    let opened: Movie | null = null
    setMovie(null)
    setError(null)
    setTime((clock.current = 0))
    void import('../moviePlayer')
      .then((m) => m.Movie.open(drawings))
      .then((m) => {
        if (!here) return m.close()
        opened = m
        if (!m.recordings.length) return setError('The video isn’t there any more.')
        setMovie(m)
        setPlaying(true)
      })
      .catch((err: Error) => here && setError(`The video can’t be played: ${err.message}`))
    return () => {
      here = false
      opened?.close()
    }
  }, [drawings])

  const plan = useMemo(
    () => (movie ? planMovie(movie.recordings, length, { panels: look !== 'window', zoomedIn: skipZoomedIn }) : null),
    [movie, length, look, skipZoomedIn]
  )
  const layout = useMemo(() => (movie ? layoutLook({ look, corner }, movie.recordings, movie.referenceSizes) : NOTHING), [movie, look, corner])

  // Show what the clock says; a picture that takes long is skipped, never queued.
  const now = useRef({ movie, plan, layout })
  now.current = { movie, plan, layout }
  const busy = useRef(false)
  const on = useRef<{ shot: unknown; layout: unknown }>({ shot: null, layout: null })
  const show = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      for (;;) {
        // Read again each time round: the look may have changed meanwhile.
        const { movie: m, plan: p, layout: l } = now.current
        const context = canvas.current?.getContext('2d')
        if (!m || !p?.shots.length || !context) break
        const shot = p.shots[shotAt(p, clock.current)]
        if (on.current.shot === shot && on.current.layout === l) break
        await m.draw(context, shot, l)
        on.current = { shot, layout: l }
      }
    } catch (err) {
      setPlaying(false)
      setError(`The video can’t be played: ${(err as Error).message}`)
    } finally {
      busy.current = false
    }
  }, [])

  // Another video, look or length: draw at the same place, or at the end of a shorter one.
  useEffect(() => {
    if (!plan) return
    setTime((clock.current = Math.min(clock.current, plan.seconds)))
    on.current = { shot: null, layout: null }
    void show()
  }, [show, plan, layout])

  useEffect(() => {
    if (!playing || !plan) return
    let last = performance.now()
    let id = requestAnimationFrame(function step(t) {
      clock.current = Math.min(plan.seconds, clock.current + Math.max(0, t - last) / 1000)
      last = t
      setTime(clock.current)
      void show()
      if (clock.current >= plan.seconds) setPlaying(false)
      else id = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(id)
  }, [playing, plan, show])

  return {
    canvas,
    movie,
    plan,
    layout,
    error,
    playing,
    time,
    drawing: movie && plan?.shots.length ? movie.recordings[plan.shots[shotAt(plan, time)].recording].drawing : undefined,
    toggle: () => {
      if (!plan) return
      if (!playing && clock.current >= plan.seconds) setTime((clock.current = 0))
      setPlaying(!playing)
    },
    pause: () => setPlaying(false),
    seek: (seconds) => {
      setPlaying(false)
      setTime((clock.current = seconds))
      void show()
    }
  }
}

function Screen({ player, busy }: { player: Player; busy: boolean }) {
  const { plan, error, playing, time, layout } = player
  return (
    <>
      <div className="flex h-[56vh] min-h-32 shrink items-center justify-center bg-bg px-5 py-3">
        {error ? (
          <p role="alert" className="text-muted">
            {error}
          </p>
        ) : (
          <>
            {!plan && <p className="text-muted">Opening…</p>}
            <canvas
              ref={player.canvas}
              width={layout.width}
              height={layout.height}
              hidden={!plan}
              role="img"
              aria-label="The timelapse"
              className="max-h-full max-w-full cursor-pointer rounded"
              onClick={() => !busy && player.toggle()}
            />
          </>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3 px-5 py-3">
        <IconButton label={playing ? 'Pause (space)' : 'Play (space)'} disabled={!plan || busy} onClick={player.toggle}>
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </IconButton>
        <input
          type="range"
          aria-label="Place in the video"
          min={0}
          max={plan?.seconds ?? 1}
          step={0.01}
          value={time}
          disabled={!plan || busy}
          onChange={(e) => player.seek(Number(e.target.value))}
          className="h-1 min-w-0 flex-1 accent-[var(--blue)]"
        />
        <span className="tnum w-28 text-right text-muted" data-testid="movie-time">
          {time.toFixed(1)} / {(plan?.seconds ?? 0).toFixed(1)} s
        </span>
      </div>
    </>
  )
}

const LOOKS: { value: Look; label: string }[] = [
  { value: 'beside', label: 'Side by side' },
  { value: 'corner', label: 'In a corner' },
  { value: 'canvas', label: 'Canvas only' },
  { value: 'window', label: 'Whole window' }
]
const CORNERS: { value: Corner; label: string }[] = [
  { value: 'top-left', label: 'Top left' },
  { value: 'top-right', label: 'Top right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom-right', label: 'Bottom right' }
]
const LENGTHS: { value: MovieLength; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  ...[10, 15, 30, 60].map((n) => ({ value: n, label: `${n} seconds` })),
  { value: 'all', label: 'Every picture' }
]
const select = 'h-9 rounded-md bg-bg px-2.5 text-ink outline-none ring-1 ring-line focus:ring-blue'

/** The look and the length. They are remembered for the next timelapse. */
function Choices({ player, setup, busy }: { player: Player; setup: MovieSetup; busy: boolean }) {
  const updateSettings = useApp((s) => s.updateSettings)
  const set = (patch: Partial<MovieSetup>) => updateSettings({ movie: { ...setup, ...patch } })
  const { movie } = player
  // Without a reference there is nothing to put beside the drawing.
  const looks = movie && !movie.referenceSizes.length ? LOOKS.filter((l) => l.value === 'canvas' || l.value === 'window') : LOOKS
  const look = looks.some((l) => l.value === setup.look) ? setup.look : 'canvas'
  const zoomed = useMemo(() => !!movie && hasZoomedIn(movie.recordings), [movie])
  return (
    <fieldset disabled={busy || !movie} className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-5 py-3 disabled:opacity-60">
      <Segmented<Look> label="Look" value={look} onChange={(v) => set({ look: v })} options={looks} />
      {look === 'corner' && (
        <select aria-label="Corner" value={setup.corner} onChange={(e) => set({ corner: e.target.value as Corner })} className={select}>
          {CORNERS.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      )}
      <label className="flex items-center gap-2 text-muted">
        Length
        <select
          value={String(setup.length)}
          onChange={(e) => set({ length: e.target.value === 'auto' || e.target.value === 'all' ? e.target.value : Number(e.target.value) })}
          className={select}
        >
          {LENGTHS.map((l) => (
            <option key={l.value} value={String(l.value)}>
              {l.label}
            </option>
          ))}
        </select>
      </label>
      {zoomed && <Toggle checked={setup.skipZoomedIn} onChange={(skipZoomedIn) => set({ skipZoomedIn })} label="Leave out zoomed-in moments" />}
    </fieldset>
  )
}

interface Share {
  busy: boolean
  /** 0–1 while the video is made. */
  progress: number
  /** Where it was saved last. */
  saved: string | null
  copy(): void
  saveAs(): void
  cancel(): void
}

/** Makes the video (once per look and length) and hands it on. */
function useShare(player: Player, name: string): Share {
  const notify = useApp((s) => s.notify)
  const [progress, setProgress] = useState<number | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const made = useRef<{ plan: MoviePlan; layout: LookLayout; path: string } | null>(null)
  const abort = useRef<AbortController | null>(null)
  const { movie, plan, layout } = player

  useEffect(() => setSaved(null), [plan, layout])
  // Closing the dialog stops it.
  useEffect(() => () => abort.current?.abort(), [])

  const run = async (then: (path: string) => Promise<void>) => {
    if (!movie || !plan?.shots.length || abort.current) return
    player.pause()
    const stop = (abort.current = new AbortController())
    setProgress(0)
    try {
      const done = made.current
      const path = done?.plan === plan && done.layout === layout ? done.path : await movie.export(plan, layout, name, setProgress, stop.signal)
      if (!path || stop.signal.aborted) return
      made.current = { plan, layout, path }
      await then(path)
    } catch (err) {
      if (!stop.signal.aborted) notify(`The video couldn’t be made: ${(err as Error).message}`)
    } finally {
      abort.current = null
      setProgress(null)
    }
  }

  return {
    busy: progress !== null,
    progress: progress ?? 0,
    saved,
    copy: () =>
      void run(async (path) => {
        await window.api.copyVideo(path)
        notify('Video copied. Paste it into a chat or a folder.')
      }),
    saveAs: () =>
      void run(async (path) => {
        const to = await window.api.saveVideoAs(path)
        if (!to) return
        setSaved(to)
        notify('Video saved.')
      }),
    cancel: () => abort.current?.abort()
  }
}

function ShareBar({ share, ready }: { share: Share; ready: boolean }) {
  return (
    <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3">
      {share.busy ? (
        <>
          <span className="tnum mr-auto text-muted" role="status">
            Making the video… {Math.round(share.progress * 100)}%
          </span>
          <Button tone="ghost" onClick={share.cancel}>
            Cancel
          </Button>
        </>
      ) : (
        <>
          {share.saved && (
            <Button tone="ghost" onClick={() => void window.api.revealLinkedFile(share.saved!)}>
              Show in folder
            </Button>
          )}
          <Button disabled={!ready} onClick={share.saveAs}>
            Save as…
          </Button>
          <Button tone="primary" disabled={!ready} onClick={share.copy}>
            <Copy size={15} /> Copy video
          </Button>
        </>
      )}
    </div>
  )
}

const EVERY: { value: string; label: string }[] = [
  { value: 'auto', label: 'Auto (by the length of the pose)' },
  ...[0.5, 1, 2, 5, 10].map((n) => ({ value: String(n), label: n === 1 ? '1 second' : `${n} seconds` }))
]

/**
 * The switch itself: on Practice, next to the canvas capture it shares its
 * window with, and in Settings. It is one setting, so both always agree.
 */
export function TimelapseSwitch({ hint }: { hint?: React.ReactNode }) {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const setup: TimelapseSettings = { ...DEFAULT_TIMELAPSE, ...settings.timelapse }
  return (
    <div className="grid gap-2">
      <Toggle checked={setup.on} onChange={(on) => updateSettings({ timelapse: { ...setup, on } })} label="Record a timelapse while I draw" hint={hint} />
      {setup.on && !settings.captureWindow && (
        <p role="status" className="text-[12.5px] text-red">
          Nothing is recorded yet: choose your drawing app’s window first{settings.captureRegion ? ' (a fixed screen area can’t be recorded)' : ''}.
        </p>
      )}
    </div>
  )
}

/** Whether a session records a timelapse, as things are set now. */
export const useTimelapseOn = () => useApp((s) => !!s.settings.timelapse?.on && !!s.settings.captureWindow)

/** Settings: on or off, how often, how big. */
export function TimelapseSetup() {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const setup: TimelapseSettings = { ...DEFAULT_TIMELAPSE, ...settings.timelapse }
  const set = (patch: Partial<TimelapseSettings>) => updateSettings({ timelapse: { ...setup, ...patch } })
  return (
    <div className="grid gap-3">
      <TimelapseSwitch hint="Each pose gets its own video. Pauses, rests and moments where nothing changes are left out." />
      {setup.on && (
        <>
          <label className="flex items-center gap-3 text-muted">
            <span className="w-28">Picture every</span>
            <select
              value={String(setup.every)}
              onChange={(e) => set({ every: e.target.value === 'auto' ? 'auto' : Number(e.target.value) })}
              className="h-9 rounded-md bg-surface px-2.5 text-ink outline-none ring-1 ring-line focus:ring-blue"
            >
              {EVERY.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-center gap-3 text-muted">
            <span className="w-28">Resolution</span>
            <Segmented<TimelapseSize>
              label="Resolution"
              value={setup.size}
              onChange={(size) => set({ size })}
              options={[
                { value: '720p', label: '720p' },
                { value: '1080p', label: '1080p' },
                { value: 'window', label: 'Same as the window' }
              ]}
            />
          </div>
          <p className="text-[12.5px] text-muted">The size is for the whole window, and the canvas is cut from it, so a smaller one makes the drawing softer.</p>
        </>
      )}
    </div>
  )
}
