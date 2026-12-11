// Your own mistake tags. Tags are plain words saved on each pose, so the list
// is only what Review offers: removing a tag from it keeps it on the poses
// that have it (and in Stats); renaming one renames it on every pose, so its
// history stays together. Pure, so it can be tested.

import { MISTAKES, type SessionRecord, type Settings } from '@shared/types'

export function normalizeTag(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 30)
}

/** The tags Review offers, in order (the built-in list until you change it). */
export function mistakeList(settings: Pick<Settings, 'mistakeTags'>): string[] {
  const list = Array.isArray(settings.mistakeTags) ? settings.mistakeTags.map(normalizeTag).filter(Boolean) : [...MISTAKES]
  return [...new Set(list)]
}

/** The list a pose shows: yours, then any tag it has that isn't in your list any more. */
export function tagsFor(list: string[], poseTags: string[]): string[] {
  return [...list, ...poseTags.filter((t) => !list.includes(t))]
}

/** Rename a tag on every pose that has it (a pose that has both keeps one). Unchanged sessions stay the same objects. */
export function renameTag(sessions: SessionRecord[], from: string, to: string): SessionRecord[] {
  if (!from || !to || from === to) return sessions
  return sessions.map((s) => {
    if (!s.poses.some((p) => p.mistakes.includes(from))) return s
    return {
      ...s,
      poses: s.poses.map((p) => (p.mistakes.includes(from) ? { ...p, mistakes: [...new Set(p.mistakes.map((m) => (m === from ? to : m)))] } : p))
    }
  })
}

/** How many poses have a tag. */
export function tagUse(sessions: SessionRecord[], tag: string): number {
  let n = 0
  for (const s of sessions) for (const p of s.poses) if (p.mistakes.includes(tag)) n++
  return n
}
