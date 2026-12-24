// Review data changes, kept pure so they can be tested: removing and renaming
// the images of a drawing (canvas capture, photos of the drawing, page photos).

import type { Crop } from '@shared/capture'
import type { PoseResult, SessionRecord, Stroke } from '@shared/types'

/** Marks on the reference are stored with the drawing marks, under this key. */
export const REFERENCE_KEY = '@reference'

/**
 * Marks made in overlay (your drawing over the reference) are kept apart
 * from the side-by-side marks on the same drawing, under this key, so
 * clearing one layout never clears the other.
 */
export function overlayKey(path: string): string {
  return `@overlay:${path}`
}

export type SourceKind = 'capture' | 'photo' | 'page'

export interface SourceRef {
  kind: SourceKind
  path: string
}

/** The name shown for an image: your own name, or capture / photo / page with a number. */
export function sourceLabel(session: Pick<SessionRecord, 'labels'>, path: string, fallback: string): string {
  return session.labels?.[path]?.trim() || fallback
}

/** Give an image your own name; an empty name goes back to the usual one. */
export function renameSource(session: SessionRecord, path: string, name: string): SessionRecord {
  const labels = { ...session.labels }
  const clean = name.trim().slice(0, 60)
  if (clean) labels[path] = clean
  else delete labels[path]
  return { ...session, labels }
}

/** A drawing's marks in both layouts, by key. */
function marksOf(pose: PoseResult | undefined, path: string): Record<string, Stroke[]> {
  const out: Record<string, Stroke[]> = {}
  for (const key of [path, overlayKey(path)]) if (pose?.marks?.[key]) out[key] = pose.marks[key]
  return out
}

function withoutMarks(pose: PoseResult, path: string): PoseResult {
  if (!pose.marks || !(path in pose.marks || overlayKey(path) in pose.marks)) return pose
  const marks = { ...pose.marks }
  delete marks[path]
  delete marks[overlayKey(path)]
  return { ...pose, marks }
}

function withoutLabel(session: SessionRecord, path: string): SessionRecord {
  if (!session.labels || !(path in session.labels)) return session
  const labels = { ...session.labels }
  delete labels[path]
  return { ...session, labels }
}

/**
 * Remove one image of a drawing. A page photo belongs to the whole session,
 * so it goes from every pose (with its marks). Returns the new session and an
 * undo that puts it back into whatever the session looks like by then.
 */
export function removeSource(
  session: SessionRecord,
  poseIndex: number,
  source: SourceRef
): { session: SessionRecord; undo: (current: SessionRecord) => SessionRecord } {
  const { kind, path } = source
  const label = session.labels?.[path]
  const restoreLabel = (s: SessionRecord): SessionRecord => (label ? { ...s, labels: { ...s.labels, [path]: label } } : s)

  if (kind === 'page') {
    const at = session.pagePhotos.indexOf(path)
    const marks = new Map<number, Record<string, Stroke[]>>()
    session.poses.forEach((p, i) => {
      const m = marksOf(p, path)
      if (Object.keys(m).length) marks.set(i, m)
    })
    const next = withoutLabel(
      { ...session, pagePhotos: session.pagePhotos.filter((p) => p !== path), poses: session.poses.map((p) => withoutMarks(p, path)) },
      path
    )
    const undo = (cur: SessionRecord): SessionRecord => {
      if (cur.pagePhotos.includes(path)) return cur
      const pagePhotos = cur.pagePhotos.slice()
      pagePhotos.splice(Math.min(Math.max(at, 0), pagePhotos.length), 0, path)
      const poses = cur.poses.map((p, i) => (marks.has(i) ? { ...p, marks: { ...p.marks, ...marks.get(i)! } } : p))
      return restoreLabel({ ...cur, pagePhotos, poses })
    }
    return { session: next, undo }
  }

  const pose = session.poses[poseIndex]
  const own = marksOf(pose, path)
  const strokes = Object.keys(own).length ? own : undefined
  const setPose = (s: SessionRecord, fn: (p: PoseResult) => PoseResult): SessionRecord => ({
    ...s,
    poses: s.poses.map((p, i) => (i === poseIndex ? fn(p) : p))
  })

  if (kind === 'capture') {
    const next = withoutLabel(
      setPose(session, (p) => {
        const out = withoutMarks({ ...p }, path)
        delete out.capturePath
        return out
      }),
      path
    )
    const undo = (cur: SessionRecord): SessionRecord =>
      cur.poses[poseIndex]?.capturePath
        ? cur
        : restoreLabel(
            setPose(cur, (p) => ({ ...p, capturePath: path, ...(strokes ? { marks: { ...p.marks, ...strokes } } : {}) }))
          )
    return { session: next, undo }
  }

  const at = pose?.photos?.indexOf(path) ?? -1
  const next = withoutLabel(
    setPose(session, (p) => withoutMarks({ ...p, photos: (p.photos ?? []).filter((x) => x !== path) }, path)),
    path
  )
  const undo = (cur: SessionRecord): SessionRecord => {
    if (cur.poses[poseIndex]?.photos?.includes(path)) return cur
    return restoreLabel(
      setPose(cur, (p) => {
        const photos = (p.photos ?? []).slice()
        photos.splice(Math.min(Math.max(at, 0), photos.length), 0, path)
        return { ...p, photos, ...(strokes ? { marks: { ...p.marks, ...strokes } } : {}) }
      })
    )
  }
  return { session: next, undo }
}

/** Points on one cut of a picture, moved to where they are on another cut of it. */
function moveStrokes(strokes: Stroke[], from: Crop, to: Crop): Stroke[] {
  return strokes.map((s) =>
    s.map((p) => ({ x: (from.x + p.x * from.width - to.x) / to.width, y: (from.y + p.y * from.height - to.y) / to.height }))
  )
}

/**
 * A capture was cut again from its whole window: use the new file, with the
 * name and the marks of the old one. Marks move with the picture, so they
 * stay on the lines they were drawn on. The other way round undoes it.
 */
export function replaceCapture(session: SessionRecord, from: string, to: string, fromCrop: Crop, toCrop: Crop): SessionRecord {
  const poses = session.poses.map((p) => {
    if (p.capturePath !== from) return p
    const marks = { ...p.marks }
    for (const [a, b] of [[from, to], [overlayKey(from), overlayKey(to)]]) {
      if (!marks[a]) continue
      marks[b] = moveStrokes(marks[a], fromCrop, toCrop)
      delete marks[a]
    }
    return { ...p, capturePath: to, ...(p.marks ? { marks } : {}) }
  })
  const labels = { ...session.labels }
  if (labels[from]) {
    labels[to] = labels[from]
    delete labels[from]
  }
  return {
    ...session,
    poses,
    ...(session.drawings ? { drawings: session.drawings.map((d) => (d === from ? to : d)) } : {}),
    ...(session.labels ? { labels } : {})
  }
}

/**
 * Every file a session names: its captures and photos, kept copies of its
 * references and old marks pictures. Startup cleanup keeps all of these.
 */
export function allSessionFiles(session: SessionRecord): string[] {
  const out = filesInUse(session)
  for (const t of session.timelapse ?? []) out.add(t)
  for (const p of session.poses) {
    for (const t of p.timelapse ?? []) out.add(t)
    if (p.keptPath) out.add(p.keptPath)
    if (p.markupPath) out.add(p.markupPath)
  }
  return [...out]
}

/** Every capture and photo file a session still uses. */
export function filesInUse(session: SessionRecord): Set<string> {
  const out = new Set([...session.pagePhotos, ...(session.drawings ?? [])])
  for (const p of session.poses) {
    if (p.capturePath) out.add(p.capturePath)
    for (const ph of p.photos ?? []) out.add(ph)
  }
  return out
}
