// Watching a timelapse: the dialog Review and History open, and the settings.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SessionRecord } from '@shared/types'
import { DEFAULT_TIMELAPSE, type TimelapseSettings, type TimelapseSize } from '@shared/timelapse'
import { drawingVideos, planMovie, shotAt, type MoviePlan } from '../lib/movie'
import type { Movie } from '../moviePlayer'
import { useApp } from '../store'
import { ArrowLeft, ArrowRight, Close, Pause, Play } from './Icons'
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
  const shown = drawings[Math.min(at, drawings.length - 1)]
  const videos = useMemo(() => (shown ? [shown.videos] : []), [shown])
  const player = useMovie(videos)

  useEffect(() => {
    // Review has its own keys (arrows, tags); they rest while this is open.
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation()
      if (e.key === 'Escape') onClose()
      const el = e.target as HTMLElement
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) return
      if (e.key === ' ') {
        e.preventDefault()
        player.toggle()
      } else if (e.key === 'ArrowRight') setAt((v) => Math.min(drawings.length - 1, v + 1))
      else if (e.key === 'ArrowLeft') setAt((v) => Math.max(0, v - 1))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose, player, drawings.length])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-6" role="dialog" aria-label="Timelapse" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex max-h-full w-[min(1100px,100%)] flex-col overflow-hidden rounded-lg bg-surface shadow-[0_12px_40px_rgba(0,0,0,0.4)] ring-1 ring-line">
        <div className="flex items-center gap-2 px-5 py-3">
          <h2 className="mr-auto text-[17px] font-semibold">Timelapse</h2>
          {drawings.length > 1 && (
            <>
              <IconButton label="Previous drawing (←)" disabled={at <= 0} className="disabled:opacity-40" onClick={() => setAt(at - 1)}>
                <ArrowLeft size={18} />
              </IconButton>
              <span className="tnum min-w-20 text-center text-muted">{shown?.label}</span>
              <IconButton label="Next drawing (→)" disabled={at >= drawings.length - 1} className="disabled:opacity-40" onClick={() => setAt(at + 1)}>
                <ArrowRight size={18} />
              </IconButton>
            </>
          )}
          <IconButton label="Close (Esc)" onClick={onClose}>
            <Close size={16} />
          </IconButton>
        </div>
        <Screen player={player} />
      </div>
    </div>
  )
}

interface Player {
  canvas: React.RefObject<HTMLCanvasElement | null>
  /** Null while opening. */
  plan: MoviePlan | null
  error: string | null
  playing: boolean
  time: number
  size: { width: number; height: number }
  toggle(): void
  seek(seconds: number): void
}

/** Opens the videos and plays them on a canvas, from the start. */
function useMovie(videos: string[][]): Player {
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
      .then((m) => m.Movie.open(videos))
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
  }, [videos])

  const plan = useMemo(() => (movie ? planMovie(movie.recordings, 'auto') : null), [movie])
  const size = useMemo(() => movie?.size ?? { width: 16, height: 9 }, [movie])

  // Show what the clock says; a picture that takes long is skipped, never queued.
  const busy = useRef(false)
  const on = useRef<unknown>(null)
  const show = useCallback(async () => {
    const context = canvas.current?.getContext('2d')
    if (!movie || !plan?.shots.length || !context || busy.current) return
    busy.current = true
    try {
      for (;;) {
        const shot = plan.shots[shotAt(plan, clock.current)]
        if (on.current === shot) break
        await movie.draw(context, shot)
        on.current = shot
      }
    } catch (err) {
      setPlaying(false)
      setError(`The video can’t be played: ${(err as Error).message}`)
    } finally {
      busy.current = false
    }
  }, [movie, plan])

  useEffect(() => {
    on.current = null
    void show()
  }, [show, size])

  useEffect(() => {
    if (!playing || !plan) return
    let last = performance.now()
    let id = requestAnimationFrame(function step(now) {
      clock.current = Math.min(plan.seconds, clock.current + (now - last) / 1000)
      last = now
      setTime(clock.current)
      void show()
      if (clock.current >= plan.seconds) setPlaying(false)
      else id = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(id)
  }, [playing, plan, show])

  return {
    canvas,
    plan,
    error,
    playing,
    time,
    size,
    toggle: () => {
      if (!plan) return
      if (!playing && clock.current >= plan.seconds) setTime((clock.current = 0))
      setPlaying(!playing)
    },
    seek: (seconds) => {
      setPlaying(false)
      setTime((clock.current = seconds))
      void show()
    }
  }
}

function Screen({ player }: { player: Player }) {
  const { plan, error, playing, time, size } = player
  return (
    <>
      <div className="flex h-[60vh] min-h-0 items-center justify-center bg-bg px-5 py-3">
        {error ? (
          <p role="alert" className="text-muted">
            {error}
          </p>
        ) : (
          <>
            {!plan && <p className="text-muted">Opening…</p>}
            <canvas
              ref={player.canvas}
              width={size.width}
              height={size.height}
              hidden={!plan}
              role="img"
              aria-label="The drawing"
              className="max-h-full max-w-full cursor-pointer rounded"
              onClick={player.toggle}
            />
          </>
        )}
      </div>
      <div className="flex items-center gap-3 px-5 py-3">
        <IconButton label={playing ? 'Pause (space)' : 'Play (space)'} disabled={!plan} onClick={player.toggle}>
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </IconButton>
        <input
          type="range"
          aria-label="Place in the video"
          min={0}
          max={plan?.seconds ?? 1}
          step={0.01}
          value={time}
          disabled={!plan}
          onChange={(e) => player.seek(Number(e.target.value))}
          className="h-1 min-w-0 flex-1 accent-[var(--blue)]"
        />
        <span className="tnum w-24 text-right text-muted" data-testid="movie-time">
          {time.toFixed(1)} / {(plan?.seconds ?? 0).toFixed(1)} s
        </span>
      </div>
    </>
  )
}

const EVERY: { value: string; label: string }[] = [
  { value: 'auto', label: 'Auto (by the length of the pose)' },
  ...[0.5, 1, 2, 5, 10].map((n) => ({ value: String(n), label: n === 1 ? '1 second' : `${n} seconds` }))
]

/** Settings: on or off, how often, how big. */
export function TimelapseSetup() {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const setup: TimelapseSettings = { ...DEFAULT_TIMELAPSE, ...settings.timelapse }
  const set = (patch: Partial<TimelapseSettings>) => updateSettings({ timelapse: { ...setup, ...patch } })
  return (
    <div className="grid gap-3">
      <Toggle
        checked={setup.on}
        onChange={(on) => set({ on })}
        label="Record a timelapse while I draw"
        hint="Each pose gets its own video. Pauses, rests and moments where nothing changes are left out."
      />
      {setup.on && !settings.captureWindow && (
        <p role="status" className="text-[12.5px] text-red">
          Nothing is recorded yet: choose your drawing app’s window under Canvas capture first{settings.captureRegion ? ' (a fixed screen area can’t be recorded)' : ''}.
        </p>
      )}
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
