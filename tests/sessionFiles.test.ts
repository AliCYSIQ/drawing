import { describe, expect, it } from 'vitest'
import { unusedSessionFiles, type Listing } from '../src/shared/sessionFiles'

const D = 'C:\\Users\\me\\AppData\\Roaming\\Drawing Practice\\data'
const cap = (folder: string, file: string): Listing => ({ root: 'captures', folder, path: `${D}\\captures\\${folder}\\${file}` })
const photo = (folder: string, file: string): Listing => ({ root: 'photos', folder, path: `${D}\\photos\\${folder}\\${file}` })
const kept = (file: string): Listing => ({ root: 'kept', path: `${D}\\kept\\${file}` })

describe('unusedSessionFiles', () => {
  it('removes the files of deleted sessions and test captures', () => {
    const files = [cap('s1', '001.png'), cap('gone', '001.png'), cap('test-123', '000.png'), photo('gone', 'a.jpg')]
    expect(unusedSessionFiles(files, { ids: ['s1'], paths: [] })).toEqual([
      `${D}\\captures\\gone\\001.png`,
      `${D}\\captures\\test-123\\000.png`,
      `${D}\\photos\\gone\\a.jpg`
    ])
  })

  it('keeps every file of a session that exists, named or not', () => {
    const files = [cap('s1', '001.png'), cap('s1', '002.png'), photo('s1', 'x.jpg')]
    expect(unusedSessionFiles(files, { ids: ['s1'], paths: [] })).toEqual([])
  })

  it('keeps a free drawing session that is still going', () => {
    expect(unusedSessionFiles([cap('run', '000.png')], { ids: ['run'], paths: [] })).toEqual([])
  })

  it('keeps a file any session names, even in another folder', () => {
    const files = [cap('old', '001.png')]
    expect(unusedSessionFiles(files, { ids: [], paths: [`${D}\\captures\\old\\001.png`] })).toEqual([])
  })

  it('keeps kept copies that a session uses, and removes the rest', () => {
    const files = [kept('a.jpg'), kept('b.jpg')]
    expect(unusedSessionFiles(files, { ids: ['s1'], paths: [`${D}\\kept\\a.jpg`] })).toEqual([`${D}\\kept\\b.jpg`])
  })

  it('matches files named under an older data folder (restored on another PC)', () => {
    const files = [kept('a.jpg'), cap('x', '001.png')]
    const old = 'D:\\Old\\Drawing Practice\\data'
    expect(unusedSessionFiles(files, { ids: [], paths: [`${old}\\kept\\a.jpg`, `${old}\\captures\\x\\001.png`] })).toEqual([])
  })

  it('keeps a kept copy of any reference a session drew, even if its path was never recorded', () => {
    expect(unusedSessionFiles([kept('abc123.jpg'), kept('zzz.jpg')], { ids: [], paths: [], imageIds: ['abc123'] })).toEqual([`${D}\\kept\\zzz.jpg`])
  })

  it('removes marks files of sessions that are gone, keeps the others', () => {
    const m = (id: string): Listing => ({ root: 'marks', folder: id, path: `${D}\\marks\\${id}.json` })
    expect(unusedSessionFiles([m('s1'), m('gone')], { ids: ['s1'], paths: [] })).toEqual([`${D}\\marks\\gone.json`])
  })

  it('ignores case, as Windows does', () => {
    expect(unusedSessionFiles([kept('A.jpg')], { ids: [], paths: [`${D.toUpperCase()}\\KEPT\\a.JPG`] })).toEqual([])
  })

  it('matches folder names the way the app makes them (unsafe characters dropped)', () => {
    expect(unusedSessionFiles([cap('abc', '1.png')], { ids: ['a/b.c'], paths: [] })).toEqual([])
  })
})
