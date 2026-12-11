// "This reference over time" in Review: every time you drew the reference,
// a pick for which earlier drawing to show next to this one (then and now),
// and "revisit later", which offers the reference again on Practice.

import { thumbUrl } from '@shared/api'
import type { PoseResult } from '@shared/types'
import { ago, attemptKey, REVISIT_DAYS, type Attempt } from '../lib/referenceHistory'
import { formatSeconds } from '../lib/schedule'
import { useApp } from '../store'
import { drawingSources } from './Compare'

export function timeLine(p: PoseResult): string {
  const drew = formatSeconds(Math.round(p.spentMs / 1000))
  return p.plannedSeconds ? `${drew} of ${formatSeconds(p.plannedSeconds)}` : `${drew}, no timer`
}

const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })

export function OverTime({
  attempts,
  selfKey,
  earlier,
  compareKey,
  onCompare,
  pose,
  onRevisit
}: {
  /** Every attempt at this reference, oldest first (this one included). */
  attempts: Attempt[]
  selfKey: string
  /** Keys of the attempts made before this one. */
  earlier: Set<string>
  /** The earlier attempt shown next to this one, if any. */
  compareKey: string | null
  onCompare: (key: string | null) => void
  pose: PoseResult
  onRevisit: (at: number | undefined) => void
}) {
  const go = useApp((s) => s.go)
  const now = Date.now()
  const due = pose.revisitAt

  return (
    <section aria-label="This reference over time" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <div className="text-muted">This reference over time</div>
      {attempts.length <= 1 ? (
        <p className="text-[12.5px] text-muted/80">The first time you drew it. Mark it to revisit later, and you can compare the two drawings then.</p>
      ) : (
        <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
          {attempts.map((a) => {
            const key = attemptKey(a)
            const self = key === selfKey
            const before = earlier.has(key)
            const picture = drawingSources(a.pose, a.session.pagePhotos)[0]
            const shown = compareKey === key
            return (
              <li
                key={key}
                className={`flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-[12.5px] ring-1 ${self ? 'bg-raised ring-blue/60' : shown ? 'ring-blue' : 'ring-line'}`}
              >
                {picture ? (
                  <img src={thumbUrl(picture.path, 96)} alt="" className="h-9 w-9 shrink-0 rounded object-cover" />
                ) : (
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-surface text-[10px] text-muted">no picture</span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-ink">
                    {self ? 'This drawing' : day(a.at)}
                    {a.pose.attempt ? ` · try ${a.pose.attempt}` : ''}
                    {!self && <span className="text-muted"> · {ago(a.at, now)}</span>}
                  </div>
                  <div className="truncate text-muted">
                    {timeLine(a.pose)}
                    {a.pose.mistakes.length ? ` · ${a.pose.mistakes.join(', ')}` : ''}
                  </div>
                </div>
                {before && picture && (
                  <button
                    type="button"
                    aria-pressed={shown}
                    onClick={() => onCompare(shown ? null : key)}
                    className={`h-7 shrink-0 rounded-md px-1.5 ring-1 ${shown ? 'bg-blue-soft text-blue ring-blue' : 'text-ink ring-line hover:ring-muted'}`}
                    title="Show it next to this drawing"
                  >
                    {shown ? 'Shown' : 'Compare'}
                  </button>
                )}
                {!self && (
                  <button
                    type="button"
                    onClick={() => go({ name: 'review', sessionId: a.session.id, pose: a.index })}
                    className="h-7 shrink-0 rounded-md px-1.5 text-blue hover:bg-raised"
                    title="Open that session's review"
                  >
                    Open
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <label className="flex min-w-0 items-center justify-between gap-2 pt-1 text-[12.5px]">
        <span className="shrink-0 text-muted">Revisit later</span>
        <select
          value={due ? 'set' : ''}
          onChange={(e) => {
            const v = e.target.value
            e.currentTarget.blur()
            if (!v) return onRevisit(undefined)
            if (v === 'set') return
            const d = new Date()
            d.setHours(0, 0, 0, 0)
            d.setDate(d.getDate() + Number(v))
            onRevisit(d.getTime())
          }}
          className="h-8 min-w-0 max-w-[160px] rounded-md bg-surface px-2 text-ink outline-none ring-1 ring-line focus:ring-blue"
          aria-label="Revisit later"
        >
          <option value="">Not planned</option>
          {due && <option value="set">On {day(due)}</option>}
          {REVISIT_DAYS.map((d) => (
            <option key={d} value={d}>
              {d < 30 ? `In ${d / 7} ${d === 7 ? 'week' : 'weeks'}` : d === 30 ? 'In a month' : `In ${d / 30} months`}
            </option>
          ))}
        </select>
      </label>
      {due && <p className="text-[12px] text-muted">Practice offers it again from {day(due)}, with the same time, until you draw it.</p>}
    </section>
  )
}
