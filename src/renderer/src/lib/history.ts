// Finding past sessions: search, filters and month groups for the History
// page. Pure, so it can be tested.

import type { Challenge, Folder, SessionRecord, Skill } from '@shared/types'
import { drawingVideos } from './movie'
import { knownSkill } from './skills'

export type SessionKind = 'classic' | 'class' | 'relaxed' | 'memory' | 'free' | 'challenge' | 'redo' | 'revisit'
export type HasFilter = 'notes' | 'drawings' | 'marks' | 'flagged' | 'links' | 'timelapse'
export type DateRange = 'all' | '7d' | '30d' | 'year'

export interface HistoryFilter {
  query: string
  range: DateRange
  /** One day (yyyy-mm-dd, local), e.g. from a click on the heatmap. Wins over `range`. */
  day?: string
  /** Empty = every kind. */
  kinds: SessionKind[]
  status: 'all' | 'reviewed' | 'not-reviewed' | 'stopped'
  /** Every one listed must hold. */
  has: HasFilter[]
  /** 'all', 'none' (no skill) or a skill id. */
  skill: string
  sort: 'newest' | 'oldest' | 'longest'
}

export const NO_FILTER: HistoryFilter = { query: '', range: 'all', kinds: [], status: 'all', has: [], skill: 'all', sort: 'newest' }

export function isFiltered(f: HistoryFilter): boolean {
  return !!f.query.trim() || f.range !== 'all' || !!f.day || f.kinds.length > 0 || f.status !== 'all' || f.has.length > 0 || f.skill !== 'all'
}

export function sessionKind(s: SessionRecord): SessionKind {
  if (s.challenge) return 'challenge'
  if (s.redoOf) return 'redo'
  if (s.revisit) return 'revisit'
  return s.plan.mode
}

/** What a session has, for the "has" filters and the row's little badges. */
export function sessionHas(s: SessionRecord): Record<HasFilter, boolean> {
  return {
    notes: !!s.note?.trim() || s.poses.some((p) => !!p.note?.trim()),
    drawings: s.pagePhotos.length > 0 || !!s.drawings?.length || s.poses.some((p) => !!p.capturePath || !!p.photos?.length),
    marks: s.poses.some((p) => !!p.markupPath || Object.values(p.marks ?? {}).some((list) => list.length > 0)),
    flagged: s.poses.some((p) => p.redo),
    links: !!s.links?.length,
    timelapse: drawingVideos(s).length > 0
  }
}

export interface HistoryContext {
  /** Library folders (collections before v0.3 have the same ids). */
  folders: Pick<Folder, 'id' | 'name'>[]
  challenges: Pick<Challenge, 'id' | 'name'>[]
  skills: Skill[]
}

/** Everything a search can match in a session: notes, mistakes, folders, challenge and skill names. */
export function searchText(s: SessionRecord, ctx: HistoryContext): string {
  const names = new Set(s.boardNames ?? [])
  for (const id of [...s.plan.boardIds, ...(s.plan.folderIds ?? [])]) {
    const f = ctx.folders.find((x) => x.id === id)
    if (f) names.add(f.name)
  }
  const challenge = s.challenge ? ctx.challenges.find((c) => c.id === s.challenge!.challengeId)?.name : undefined
  const skill = ctx.skills.find((k) => k.id === s.plan.skillId)?.name
  return [
    ...names,
    challenge,
    skill,
    s.plan.mode === 'free' ? 'free drawing' : s.plan.mode,
    s.note,
    ...(s.links ?? []).map((l) => l.path.split(/[\\/]/).pop()),
    ...s.poses.flatMap((p) => [p.note, ...p.mistakes])
  ]
    .filter(Boolean)
    .join(' \n ')
    .toLowerCase()
}

function startOfDay(ts: number): number {
  const d = new Date(ts)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function dayOf(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function filterSessions(sessions: SessionRecord[], f: HistoryFilter, ctx: HistoryContext, now = Date.now()): SessionRecord[] {
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean)
  const since =
    f.range === '7d'
      ? startOfDay(now) - 6 * 86_400_000
      : f.range === '30d'
        ? startOfDay(now) - 29 * 86_400_000
        : f.range === 'year'
          ? new Date(new Date(now).getFullYear(), 0, 1).getTime()
          : 0
  const out = sessions.filter((s) => {
    if (f.day ? dayOf(s.startedAt) !== f.day : s.startedAt < since) return false
    if (f.kinds.length && !f.kinds.includes(sessionKind(s))) return false
    if (f.status === 'reviewed' && !s.reviewed) return false
    if (f.status === 'not-reviewed' && (s.reviewed || !s.finished || s.plan.mode === 'free')) return false
    if (f.status === 'stopped' && s.finished) return false
    if (f.skill !== 'all') {
      const skill = knownSkill(ctx.skills, s.plan.skillId)
      if (f.skill === 'none' ? !!skill : skill !== f.skill) return false
    }
    if (f.has.length) {
      const has = sessionHas(s)
      if (!f.has.every((h) => has[h])) return false
    }
    if (words.length) {
      const text = searchText(s, ctx)
      if (!words.every((w) => text.includes(w))) return false
    }
    return true
  })
  const by = {
    newest: (a: SessionRecord, b: SessionRecord) => b.startedAt - a.startedAt,
    oldest: (a: SessionRecord, b: SessionRecord) => a.startedAt - b.startedAt,
    longest: (a: SessionRecord, b: SessionRecord) => b.activeMs - a.activeMs || b.startedAt - a.startedAt
  }
  return out.sort(by[f.sort])
}

export interface MonthGroup {
  key: string
  label: string
  sessions: SessionRecord[]
  activeMs: number
}

/** Sessions in order, cut into months ("October 2026"). Sorting by length gives one group. */
export function groupByMonth(list: SessionRecord[], byMonth = true): MonthGroup[] {
  if (!byMonth) return list.length ? [{ key: 'all', label: '', sessions: list, activeMs: list.reduce((a, s) => a + s.activeMs, 0) }] : []
  const groups: MonthGroup[] = []
  for (const s of list) {
    const d = new Date(s.startedAt)
    const key = `${d.getFullYear()}-${d.getMonth()}`
    let g = groups[groups.length - 1]
    if (!g || g.key !== key) {
      g = { key, label: d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), sessions: [], activeMs: 0 }
      groups.push(g)
    }
    g.sessions.push(s)
    g.activeMs += s.activeMs
  }
  return groups
}

/** The first note written in a session, for a preview line. */
export function firstNote(s: SessionRecord): string | undefined {
  return s.note?.trim() || s.poses.find((p) => p.note?.trim())?.note?.trim()
}
