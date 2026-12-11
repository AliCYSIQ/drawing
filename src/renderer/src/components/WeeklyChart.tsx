// Practice per week: one bar per week, minutes or poses. One series, so one
// colour and no legend; hovering a bar shows its week and figures, and every
// bar has a text label for screen readers.

import { useState } from 'react'
import type { Week } from '../lib/progress'
import { formatDuration } from '../lib/schedule'
import { Segmented } from './ui'

type Measure = 'minutes' | 'poses'

const short = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

export function WeeklyChart({ weeks }: { weeks: Week[] }) {
  const [measure, setMeasure] = useState<Measure>('minutes')
  const [hover, setHover] = useState<number | null>(null)
  const value = (w: Week) => (measure === 'minutes' ? w.minutes : w.poses)
  const max = Math.max(...weeks.map(value), 0)
  // A round top for the scale, so the label reads well.
  const top = max <= 0 ? 1 : measure === 'minutes' ? Math.max(30, Math.ceil(max / 30) * 30) : Math.max(5, Math.ceil(max / 5) * 5)
  const fmt = (n: number) => (measure === 'minutes' ? (n ? formatDuration(n * 60) : '0') : String(Math.round(n)))
  const describe = (w: Week) =>
    `Week of ${short(w.start)}: ${w.minutes ? formatDuration(w.minutes * 60) : 'no practice'}, ${w.poses} ${w.poses === 1 ? 'pose' : 'poses'}, ${w.sessions} ${w.sessions === 1 ? 'session' : 'sessions'}`

  return (
    <figure className="grid gap-3">
      <div className="flex items-center justify-between">
        <figcaption className="text-[15px] font-semibold">Practice per week</figcaption>
        <Segmented<Measure>
          label="Show"
          value={measure}
          onChange={setMeasure}
          options={[
            { value: 'minutes', label: 'Time' },
            { value: 'poses', label: 'Poses' }
          ]}
        />
      </div>
      <div className="relative grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
        <div className="flex h-36 flex-col justify-between text-right text-[11px] text-muted tnum">
          <span>{fmt(top)}</span>
          <span>0</span>
        </div>
        <div className="relative h-36 border-b border-line" onPointerLeave={() => setHover(null)}>
          <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-line/70" />
          <div className="absolute inset-0 flex items-end gap-[3px]">
            {weeks.map((w, i) => {
              const h = (value(w) / top) * 100
              return (
                <div
                  key={w.start}
                  role="img"
                  aria-label={describe(w)}
                  className="relative flex h-full flex-1 items-end"
                  onPointerEnter={() => setHover(i)}
                >
                  {h > 0 && (
                    <div
                      className={`w-full rounded-t-[4px] transition-colors ${hover === i ? 'bg-blue' : 'bg-blue/75'}`}
                      style={{ height: `max(${h}%, 2px)` }}
                    />
                  )}
                </div>
              )
            })}
          </div>
          {hover !== null && (
            <div
              // Kept inside the chart: centred on its bar, but flush with the edge for the first and last bars.
              className={`pointer-events-none absolute bottom-full z-10 mb-2 whitespace-nowrap rounded-md bg-raised px-2.5 py-1.5 text-[12px] text-ink shadow-[0_6px_20px_rgba(0,0,0,0.35)] ring-1 ring-line ${
                hover < 2 ? '' : hover >= weeks.length - 2 ? '-translate-x-full' : '-translate-x-1/2'
              }`}
              style={{ left: `${((hover < 2 ? hover : hover >= weeks.length - 2 ? hover + 1 : hover + 0.5) / weeks.length) * 100}%` }}
            >
              <div className="font-semibold">Week of {short(weeks[hover].start)}</div>
              <div className="text-muted tnum">
                {weeks[hover].minutes ? formatDuration(weeks[hover].minutes * 60) : 'No practice'} · {weeks[hover].poses} {weeks[hover].poses === 1 ? 'pose' : 'poses'} ·{' '}
                {weeks[hover].sessions} {weeks[hover].sessions === 1 ? 'session' : 'sessions'}
              </div>
            </div>
          )}
        </div>
        <span />
        <div className="flex justify-between pt-1 text-[11px] text-muted">
          <span>{short(weeks[0].start)}</span>
          <span>{short(weeks[Math.floor(weeks.length / 2)].start)}</span>
          <span>This week</span>
        </div>
      </div>
    </figure>
  )
}
