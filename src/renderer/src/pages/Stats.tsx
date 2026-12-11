import { useMemo, useState } from 'react'
import { Heatmap } from '../components/Heatmap'
import { SessionRow } from '../components/SessionRow'
import { Empty, PageHeader } from '../components/ui'
import { formatDuration } from '../lib/schedule'
import { knownSkill } from '../lib/skills'
import {
  currentStreak,
  longestStreak,
  minutesByDay,
  sessionsForSkill,
  skillTotals,
  totals,
  type SkillFilter,
  type SkillTotal
} from '../lib/stats'
import { useApp } from '../store'
import { WeeklyChart } from '../components/WeeklyChart'
import { mistakeTrends, timeUse, weekly, weekSoFar } from '../lib/progress'

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`

export function Stats() {
  const allSessions = useApp((s) => s.sessions)
  const skills = useApp((s) => s.skills)
  const go = useApp((s) => s.go)
  const [picked, setPicked] = useState<SkillFilter>('all')

  const perSkill = useMemo(() => skillTotals(allSessions, skills), [allSessions, skills])
  const hasUntagged = perSkill.some((r) => !r.skillId)
  // A skill deleted while it was picked falls back to everything.
  const filter: SkillFilter = picked === 'all' || (picked === 'none' && hasUntagged) || knownSkill(skills, picked) ? picked : 'all'
  const filterName = filter === 'all' ? null : filter === 'none' ? 'No skill' : skills.find((k) => k.id === filter)?.name
  const sessions = useMemo(() => sessionsForSkill(allSessions, skills, filter), [allSessions, skills, filter])

  const byDay = useMemo(() => minutesByDay(sessions), [sessions])
  const t = useMemo(() => totals(sessions), [sessions])
  const history = useMemo(() => [...sessions].sort((a, b) => b.startedAt - a.startedAt), [sessions])
  const now = Date.now()
  const weeks = useMemo(() => weekly(sessions, now), [sessions]) // eslint-disable-line react-hooks/exhaustive-deps
  const soFar = useMemo(() => weekSoFar(sessions, now), [sessions]) // eslint-disable-line react-hooks/exhaustive-deps
  const trends = useMemo(() => mistakeTrends(sessions, now), [sessions]) // eslint-disable-line react-hooks/exhaustive-deps
  const use = useMemo(() => timeUse(sessions.filter((s) => s.startedAt >= now - 30 * 86_400_000).flatMap((s) => s.poses)), [sessions]) // eslint-disable-line react-hooks/exhaustive-deps

  const figures: { label: string; value: string }[] = [
    { label: 'Total practice', value: formatDuration(t.minutes * 60) },
    { label: 'Sessions', value: String(t.sessions) },
    { label: 'Poses drawn', value: String(t.images) },
    { label: 'Current streak', value: days(currentStreak(byDay, new Date())) },
    { label: 'Longest streak', value: days(longestStreak(byDay)) }
  ]

  return (
    <div className="page-form">
      <PageHeader title="Stats">
        {skills.length > 0 && (
          <div role="radiogroup" aria-label="Show stats for" className="flex flex-wrap gap-1.5">
            {[
              { value: 'all', label: 'All skills' },
              ...skills.map((k) => ({ value: k.id, label: k.name })),
              ...(hasUntagged ? [{ value: 'none', label: 'No skill' }] : [])
            ].map((o) => (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={filter === o.value}
                onClick={() => setPicked(o.value)}
                className={`h-8 rounded-full px-3 text-[13px] ring-1 transition-colors ${
                  filter === o.value ? 'bg-blue-soft text-blue ring-blue' : 'text-muted ring-line hover:text-ink'
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        )}
      </PageHeader>
      <section aria-label={filterName ? `Practice heatmap: ${filterName}` : 'Practice heatmap'} className="rounded-lg bg-surface p-5 ring-1 ring-line">
        <Heatmap sessions={sessions} onDay={(day) => go({ name: 'history', day })} />
        <p className="mt-1 text-[12px] text-muted">Click a day to see its sessions.</p>
      </section>

      <dl className="mt-6 grid grid-cols-5 gap-4">
        {figures.map((f) => (
          <div key={f.label}>
            <dt className="text-[12.5px] text-muted">{f.label}</dt>
            <dd className="tnum text-[22px] font-semibold tracking-[-0.01em]">{f.value}</dd>
          </div>
        ))}
      </dl>

      <section aria-label="Progress" className="mt-10 grid grid-cols-[minmax(0,1fr)_minmax(240px,300px)] gap-8">
        <WeeklyChart weeks={weeks} />
        <dl className="grid content-start gap-4">
          <div>
            <dt className="text-[12.5px] text-muted">This week so far</dt>
            <dd className="tnum text-[22px] font-semibold tracking-[-0.01em]">{soFar.thisWeek ? formatDuration(soFar.thisWeek * 60) : '0m'}</dd>
            <dd className="text-[12.5px] text-muted">
              {soFar.lastWeek || soFar.thisWeek
                ? `${soFar.lastWeek ? formatDuration(soFar.lastWeek * 60) : 'nothing'} by this time last week`
                : 'Nothing yet this week or by this time last week.'}
            </dd>
          </div>
          <div>
            <dt className="text-[12.5px] text-muted">Time used, last 30 days</dt>
            <dd className="tnum text-[22px] font-semibold tracking-[-0.01em]">{use.share === null ? '–' : `${Math.round(use.share * 100)}%`}</dd>
            <dd className="text-[12.5px] text-muted">
              {use.share === null
                ? 'Of the time timed poses give you.'
                : `Of the time each pose gives you, over ${use.poses} timed ${use.poses === 1 ? 'pose' : 'poses'}${use.endedEarly ? `; ${use.endedEarly} ended early` : ''}${use.skipped ? `, ${use.skipped} skipped` : ''}.`}
            </dd>
          </div>
        </dl>
      </section>

      <MistakeTrends trends={trends} />

      {skills.length > 0 && <SkillTable rows={perSkill} />}

      <div className="mt-10 flex items-baseline gap-3 pb-3">
        <h2 className="text-[17px] font-semibold">Recent sessions{filterName ? `: ${filterName}` : ''}</h2>
        {history.length > 0 && (
          <button type="button" onClick={() => go({ name: 'history' })} className="text-blue hover:underline">
            All {history.length} in History
          </button>
        )}
      </div>
      {!history.length ? (
        filterName ? (
          <Empty title={`No sessions for ${filterName} yet`}>Pick a skill on the Practice page, and its sessions show up here.</Empty>
        ) : (
          <Empty title="No sessions yet">Your sessions show up here, and each one opens its review.</Empty>
        )
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {history.slice(0, 5).map((s) => (
            <SessionRow key={s.id} session={s} showSkill={filter === 'all'} />
          ))}
        </ul>
      )}
    </div>
  )
}

/** How often each mistake was tagged lately, against the month before (per 10 reviewed poses). */
function MistakeTrends({ trends }: { trends: ReturnType<typeof mistakeTrends> }) {
  return (
    <>
      <h2 className="mt-10 pb-1 text-[17px] font-semibold">Mistakes over time</h2>
      {!trends.rows.length ? (
        <p className="text-muted">
          {trends.recentPoses || trends.beforePoses
            ? 'Shows once you have reviewed poses both in the last 30 days and in the 30 days before.'
            : 'Tag mistakes in Review, and this shows how often each comes up now compared with the month before.'}
        </p>
      ) : (
        <>
          <p className="pb-3 text-[12.5px] text-muted">
            Times per 10 reviewed poses: the last 30 days ({trends.recentPoses} poses) against the 30 days before ({trends.beforePoses} poses).
          </p>
          <table className="w-full">
            <thead>
              <tr className="text-left text-[12.5px] text-muted">
                <th className="pb-2 font-normal">Mistake</th>
                <th className="w-32 pb-2 text-right font-normal">Before</th>
                <th className="w-32 pb-2 text-right font-normal">Last 30 days</th>
                <th className="w-40 pb-2 text-right font-normal">
                  <span className="sr-only">Change</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line border-y border-line">
              {trends.rows.map((r) => {
                const d = Math.round((r.recent - r.before) * 10) / 10
                return (
                  <tr key={r.mistake}>
                    <td className="py-2.5 first-letter:uppercase">{r.mistake}</td>
                    <td className="tnum py-2.5 text-right text-muted">{r.before}</td>
                    <td className="tnum py-2.5 text-right text-ink">{r.recent}</td>
                    <td className="tnum py-2.5 text-right text-[12.5px] text-muted">{d === 0 ? 'same' : d < 0 ? `↓ ${-d} fewer` : `↑ ${d} more`}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </>
      )}
    </>
  )
}

/** Time and sessions per skill, with a bar for each skill's share of the most practiced one. */
function SkillTable({ rows }: { rows: SkillTotal[] }) {
  const most = Math.max(0, ...rows.map((r) => r.minutes))
  return (
    <>
      <h2 className="mt-10 pb-3 text-[17px] font-semibold">Skills</h2>
      <table className="w-full">
        <thead>
          <tr className="text-left text-[12.5px] text-muted">
            <th className="pb-2 font-normal">Skill</th>
            <th className="w-24 pb-2 text-right font-normal">Sessions</th>
            <th className="w-24 pb-2 text-right font-normal">Time</th>
            <th className="w-[32%] pb-2 pl-6 font-normal">
              <span className="sr-only">Time compared with your most practiced skill</span>
            </th>
            <th className="w-36 pb-2 text-right font-normal">Last practiced</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line border-y border-line">
          {rows.map((r) => (
            <tr key={r.skillId ?? 'none'}>
              <td className={`py-2.5 ${r.skillId ? 'text-ink' : 'text-muted'}`}>{r.name}</td>
              <td className="tnum py-2.5 text-right text-ink">{r.sessions}</td>
              <td className="tnum py-2.5 text-right text-ink">{r.minutes ? formatDuration(r.minutes * 60) : '–'}</td>
              <td className="py-2.5 pl-6" title={`${r.name}: ${r.minutes ? formatDuration(r.minutes * 60) : 'no practice yet'}`}>
                {r.minutes > 0 && (
                  <div
                    className="h-2 min-w-[2px] rounded-r-[4px] bg-blue"
                    style={{ width: `${(r.minutes / most) * 100}%` }}
                  />
                )}
              </td>
              <td className="py-2.5 text-right text-muted">
                {r.lastAt ? new Date(r.lastAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : 'Not yet'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
