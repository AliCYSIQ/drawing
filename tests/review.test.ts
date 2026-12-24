import { describe, expect, it } from 'vitest'
import { DEFAULT_PLAN, type PoseResult, type SessionRecord } from '@shared/types'
import { filesInUse, overlayKey, REFERENCE_KEY, removeSource, renameSource, replaceCapture } from '../src/renderer/src/lib/review'

const pose = (extra: Partial<PoseResult> = {}): PoseResult => ({
  imageId: 'a',
  imagePath: '/refs/a.png',
  plannedSeconds: 60,
  spentMs: 60_000,
  skipped: false,
  mistakes: [],
  redo: false,
  ...extra
})

const line = [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }]

const session = (): SessionRecord => ({
  id: 's',
  startedAt: 0,
  endedAt: 1,
  activeMs: 120_000,
  plan: DEFAULT_PLAN,
  finished: true,
  reviewed: false,
  pagePhotos: ['/p/page1.jpg', '/p/page2.jpg'],
  labels: { '/p/page1.jpg': 'Sketchbook' },
  poses: [
    pose({ capturePath: '/c/1.png', photos: ['/p/photo.jpg'], marks: { '/p/page1.jpg': [line], '/c/1.png': [line] } }),
    pose({ marks: { '/p/page1.jpg': [line, line] } })
  ]
})

describe('removing a drawing image', () => {
  it('a page leaves the whole session, with its marks on every pose and its name', () => {
    const { session: next } = removeSource(session(), 0, { kind: 'page', path: '/p/page1.jpg' })
    expect(next.pagePhotos).toEqual(['/p/page2.jpg'])
    expect(next.poses.every((p) => !p.marks?.['/p/page1.jpg'])).toBe(true)
    expect(next.poses[0].marks?.['/c/1.png']).toHaveLength(1)
    expect(next.labels?.['/p/page1.jpg']).toBeUndefined()
  })

  it('undo puts a page back in its place with its marks and name', () => {
    const before = session()
    const { session: next, undo } = removeSource(before, 0, { kind: 'page', path: '/p/page1.jpg' })
    const back = undo(next)
    expect(back.pagePhotos).toEqual(before.pagePhotos)
    expect(back.poses[1].marks?.['/p/page1.jpg']).toHaveLength(2)
    expect(back.labels?.['/p/page1.jpg']).toBe('Sketchbook')
    // Undo twice does nothing more.
    expect(undo(back).pagePhotos).toEqual(before.pagePhotos)
  })

  it('a photo or capture leaves only its own pose', () => {
    const { session: noPhoto } = removeSource(session(), 0, { kind: 'photo', path: '/p/photo.jpg' })
    expect(noPhoto.poses[0].photos).toEqual([])
    const { session: noCapture, undo } = removeSource(session(), 0, { kind: 'capture', path: '/c/1.png' })
    expect(noCapture.poses[0].capturePath).toBeUndefined()
    expect(noCapture.poses[0].marks?.['/c/1.png']).toBeUndefined()
    const back = undo(noCapture)
    expect(back.poses[0].capturePath).toBe('/c/1.png')
    expect(back.poses[0].marks?.['/c/1.png']).toHaveLength(1)
  })

  it('undo keeps changes made after the removal', () => {
    const { session: next, undo } = removeSource(session(), 0, { kind: 'photo', path: '/p/photo.jpg' })
    const edited = { ...next, poses: next.poses.map((p, i) => (i === 1 ? { ...p, note: 'tilt' } : p)) }
    const back = undo(edited)
    expect(back.poses[0].photos).toEqual(['/p/photo.jpg'])
    expect(back.poses[1].note).toBe('tilt')
  })

  it('files still in use: a removed file is only deleted once nothing uses it', () => {
    const { session: next } = removeSource(session(), 0, { kind: 'page', path: '/p/page1.jpg' })
    expect(filesInUse(next).has('/p/page1.jpg')).toBe(false)
    expect(filesInUse(next).has('/c/1.png')).toBe(true)
  })
})

describe('marks in each layout', () => {
  it('overlay marks are kept apart from side-by-side marks on the same drawing, and go and come back with it', () => {
    const s = session()
    s.poses[0].marks = { '/c/1.png': [line], [overlayKey('/c/1.png')]: [line, line] }
    const { session: next, undo } = removeSource(s, 0, { kind: 'capture', path: '/c/1.png' })
    expect(next.poses[0].marks).toEqual({})
    const back = undo(next)
    expect(back.poses[0].marks?.['/c/1.png']).toHaveLength(1)
    expect(back.poses[0].marks?.[overlayKey('/c/1.png')]).toHaveLength(2)
  })

  it('a free drawing’s pictures count as files in use', () => {
    expect(filesInUse({ ...session(), drawings: ['/c/f/001.png'] }).has('/c/f/001.png')).toBe(true)
  })
})

describe('renaming', () => {
  it('a name is trimmed; an empty name goes back to the usual one', () => {
    expect(renameSource(session(), '/c/1.png', '  First try ').labels?.['/c/1.png']).toBe('First try')
    expect(renameSource(session(), '/p/page1.jpg', '   ').labels?.['/p/page1.jpg']).toBeUndefined()
  })
})

describe('a capture cut again from its whole window', () => {
  const from = 'captures/s/001.png'
  const to = 'captures/s/001-c1.png'
  const small = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }
  const whole = { x: 0, y: 0, width: 1, height: 1 }
  const pose = (capturePath: string) => ({ imageId: 'i', imagePath: 'i.jpg', plannedSeconds: 30, spentMs: 1000, skipped: false, mistakes: [], redo: false, capturePath })
  const session = {
    id: 's',
    startedAt: 0,
    endedAt: 1,
    activeMs: 1,
    plan: {},
    poses: [
      { ...pose(from), marks: { [from]: [[{ x: 0.5, y: 0.5 }, { x: 0, y: 1 }]], [overlayKey(from)]: [[{ x: 1, y: 0 }]], [REFERENCE_KEY]: [[{ x: 0.1, y: 0.2 }]] } },
      pose('captures/s/002.png')
    ],
    finished: true,
    reviewed: false,
    pagePhotos: [],
    labels: { [from]: 'Arm study' },
    drawings: [from, 'photos/s/a.jpg']
  } as unknown as SessionRecord

  it('takes the name along, and the marks stay on the same lines', () => {
    const next = replaceCapture(session, from, to, small, whole)
    expect(next.poses[0].capturePath).toBe(to)
    expect(next.poses[1]).toBe(session.poses[1])
    expect(next.labels).toEqual({ [to]: 'Arm study' })
    expect(next.drawings).toEqual([to, 'photos/s/a.jpg'])
    expect(next.poses[0].marks).toEqual({
      [to]: [[{ x: 0.5, y: 0.5 }, { x: 0.25, y: 0.75 }]],
      [overlayKey(to)]: [[{ x: 0.75, y: 0.25 }]],
      [REFERENCE_KEY]: [[{ x: 0.1, y: 0.2 }]]
    })
  })

  it('the other way round is the undo', () => {
    expect(replaceCapture(replaceCapture(session, from, to, small, whole), to, from, whole, small)).toEqual(session)
  })
})
