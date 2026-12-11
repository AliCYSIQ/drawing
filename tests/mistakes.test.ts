import { describe, expect, it } from 'vitest'
import { DEFAULT_PLAN, MISTAKES, type SessionRecord } from '../src/shared/types'
import { mistakeList, normalizeTag, renameTag, tagsFor, tagUse } from '../src/renderer/src/lib/mistakes'

const s = (id: string, tags: string[][]): SessionRecord => ({
  id,
  startedAt: 0,
  endedAt: 0,
  activeMs: 0,
  plan: DEFAULT_PLAN,
  poses: tags.map((mistakes) => ({ imageId: 'a', imagePath: 'a', plannedSeconds: 30, spentMs: 1, skipped: false, mistakes, redo: false })),
  finished: true,
  reviewed: true,
  pagePhotos: []
})

describe('mistake tags', () => {
  it('the built-in list until you change it', () => {
    expect(mistakeList({})).toEqual([...MISTAKES])
    expect(mistakeList({ mistakeTags: ['Tilt ', 'tilt', '', 'line of action'] })).toEqual(['tilt', 'line of action'])
  })
  it('tags a pose has that left the list still show', () => {
    expect(tagsFor(['tilt'], ['stiff', 'tilt'])).toEqual(['tilt', 'stiff'])
  })
  it('renames on every pose, merging duplicates, leaving other sessions untouched', () => {
    const a = s('a', [['tilt', 'stiff'], ['stiff']])
    const b = s('b', [['placement']])
    const out = renameTag([a, b], 'stiff', 'tilt')
    expect(out[0].poses.map((p) => p.mistakes)).toEqual([['tilt'], ['tilt']])
    expect(out[1]).toBe(b)
    expect(tagUse(out, 'tilt')).toBe(2)
  })
  it('normalizes', () => {
    expect(normalizeTag('  Line   Of Action ')).toBe('line of action')
  })
})
