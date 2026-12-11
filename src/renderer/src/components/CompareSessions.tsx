// Two to four sessions side by side: how long, how many poses, time per
// pose, how much of the given time you used, and what you tagged.

import { useEffect } from 'react'
import type { SessionRecord } from '@shared/types'
import { summarize } from '../lib/progress'
import { formatDuration, formatSeconds } from '../lib/schedule'
import { useApp } from '../store'
import { describeSession } from './SessionRow'
import { Button } from './ui'

export function CompareSessions({ sessions, onClose }: { sessions: SessionRecord[]; onClose: () => void }) {
  const challenges = useApp((s) => s.challenges)
  const go = useApp((s) => s.go)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const list = [...sessions].sort((a, b) => a.startedAt - b.startedAt)
  const sums = list.map(summarize)
  const rows: { label: string; cell: (i: number) => string }[] = [
    { label: 'Kind', cell: (i) => describeSession(list[i], challenges.find((c) => c.id === list[i].challenge?.challengeId)?.name) },
    { label: 'Practice time', cell: (i) => formatDuration(sums[i].activeMs / 1000) },
    { label: 'Poses drawn', cell: (i) => String(sums[i].poses) },
    { label: 'References', cell: (i) => String(sums[i].references) },
    { label: 'Time per pose', cell: (i) => (sums[i].avgPoseMs === null ? '–' : formatSeconds(Math.round(sums[i].avgPoseMs! / 1000))) },
    { label: 'Time used', cell: (i) => (sums[i].time.share === null ? 'no timer' : `${Math.round(sums[i].time.share! * 100)}% of the time given`) },
    { label: 'Ended early / skipped', cell: (i) => `${sums[i].time.endedEarly} / ${sums[i].time.skipped}` },
    { label: 'Mistakes tagged', cell: (i) => (sums[i].reviewed ? `${sums[i].mistakes}${sums[i].poses ? ` (${Math.round((sums[i].mistakes / sums[i].poses) * 10) / 10} per pose)` : ''}` : 'not reviewed') },
    { label: 'Most tagged', cell: (i) => sums[i].topMistakes.join(', ') || '–' },
    { label: 'Poses with marks', cell: (i) => String(sums[i].marked) },
    { label: 'Finished', cell: (i) => (sums[i].finished ? 'Yes' : 'Stopped early') }
  ]

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-bg/70 p-6" role="dialog" aria-label="Compare sessions" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="max-h-full w-[min(1100px,96vw)] overflow-auto rounded-lg bg-surface p-6 shadow-[0_12px_40px_rgba(0,0,0,0.4)] ring-1 ring-line">
        <div className="flex items-baseline justify-between pb-4">
          <h2 className="text-[17px] font-semibold">Compare sessions</h2>
          <span className="text-[12.5px] text-muted">Oldest first</span>
        </div>
        <table className="w-full table-fixed">
          <thead>
            <tr>
              <th className="w-44" />
              {list.map((s) => (
                <th key={s.id} className="pb-3 pl-4 text-left align-bottom font-normal">
                  <button type="button" className="text-left font-semibold text-ink hover:text-blue" onClick={() => go({ name: 'review', sessionId: s.id })}>
                    {new Date(s.startedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line border-y border-line">
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row" className="py-2.5 text-left font-normal text-muted">
                  {r.label}
                </th>
                {list.map((s, i) => (
                  <td key={s.id} className="tnum py-2.5 pl-4 text-ink first-letter:uppercase">
                    {r.cell(i)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-5 flex justify-end">
          <Button tone="primary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  )
}
