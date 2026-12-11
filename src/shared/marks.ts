// Review marks (red pen strokes) live in one small file per session,
// data/marks/<session id>.json, instead of inside sessions.json.
//
// Why: marks were most of sessions.json (83 KB of 97 KB after three
// sessions), and the whole file was rewritten on every pen stroke. Now a
// stroke rewrites only that session's marks file, and sessions.json stays
// small. In memory nothing changed: a pose still has `marks`, so Review,
// Undo and History work as before; only saving and loading split and join.
//
// A point is stored as two whole numbers, x and y in ten-thousandths of the
// image (the precision strokes were already rounded to), one flat list per
// stroke: [x0, y0, x1, y1, …]. About half the size of {"x":…,"y":…}.

import type { PoseResult, SessionRecord, Stroke } from './types'

export const MARKS_FORMAT = 1

/** One session's marks: by pose index, then by image key (as PoseResult.marks). */
export interface MarksFile {
  format: typeof MARKS_FORMAT
  poses: Record<string, Record<string, number[][]>>
}

const SCALE = 10_000

export function encodeStroke(s: Stroke): number[] {
  const out: number[] = []
  for (const p of s) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue
    out.push(Math.round(p.x * SCALE), Math.round(p.y * SCALE))
  }
  return out
}

export function decodeStroke(a: unknown): Stroke {
  if (!Array.isArray(a)) return []
  const out: Stroke = []
  for (let i = 0; i + 1 < a.length; i += 2) {
    const x = a[i]
    const y = a[i + 1]
    if (typeof x === 'number' && typeof y === 'number') out.push({ x: x / SCALE, y: y / SCALE })
  }
  return out
}

/** A pose's marks without empty lists (Clear leaves them; they mean nothing). */
function nonEmpty(marks: PoseResult['marks']): [string, Stroke[]][] {
  return Object.entries(marks ?? {}).filter(([, list]) => Array.isArray(list) && list.length > 0)
}

/** A session as saved in sessions.json (no marks) and its marks file (null when it has no marks). */
export function splitMarks(session: SessionRecord): { record: SessionRecord; file: MarksFile | null } {
  if (!session.poses.some((p) => p.marks)) return { record: session, file: null }
  const poses: MarksFile['poses'] = {}
  const stripped = session.poses.map((p, i) => {
    if (!p.marks) return p
    const list = nonEmpty(p.marks)
    if (list.length) poses[String(i)] = Object.fromEntries(list.map(([key, strokes]) => [key, strokes.map(encodeStroke)]))
    const { marks, ...rest } = p
    void marks
    return rest
  })
  return { record: { ...session, poses: stripped }, file: Object.keys(poses).length ? { format: MARKS_FORMAT, poses } : null }
}

/** Put a session's marks back on its poses (as loaded). Marks for poses it doesn't have are ignored. */
export function joinMarks(record: SessionRecord, file: unknown): SessionRecord {
  const poses = (file as MarksFile | null)?.poses
  if (!poses || typeof poses !== 'object') return record
  return {
    ...record,
    poses: record.poses.map((p, i) => {
      const byKey = poses[String(i)]
      if (!byKey || typeof byKey !== 'object') return p
      const marks: Record<string, Stroke[]> = { ...p.marks }
      for (const [key, strokes] of Object.entries(byKey)) if (Array.isArray(strokes)) marks[key] = strokes.map(decodeStroke).filter((s) => s.length)
      return { ...p, marks }
    })
  }
}

/** Strokes and points of a session's marks, for checking that nothing was lost. */
export function countMarks(session: SessionRecord): { strokes: number; points: number } {
  let strokes = 0
  let points = 0
  for (const p of session.poses) {
    for (const [, list] of nonEmpty(p.marks)) {
      for (const s of list) {
        const pts = s.filter((q) => q && Number.isFinite(q.x) && Number.isFinite(q.y)).length
        if (!pts) continue
        strokes++
        points += pts
      }
    }
  }
  return { strokes, points }
}

/** The file name of a session's marks, inside data/marks (unsafe characters dropped, as for its other folders). */
export function marksFileName(sessionId: string): string {
  return `${sessionId.replace(/[^a-zA-Z0-9_-]/g, '')}.json`
}
