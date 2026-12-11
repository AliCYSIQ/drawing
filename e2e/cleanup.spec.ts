// Files of deleted sessions are removed at the next start, and only those.
import { _electron as electron, expect, test } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SCHEMA_VERSION } from '../src/shared/types'

const main = join(__dirname, '..', 'out', 'main', 'index.js')

function seed(dataDir: string, sessionsText: string) {
  const d = join(dataDir, 'data')
  for (const sub of ['captures/keep', 'captures/gone', 'captures/test-1', 'photos/gone', 'kept']) mkdirSync(join(d, sub), { recursive: true })
  writeFileSync(join(d, 'captures', 'keep', '000.png'), 'x')
  writeFileSync(join(d, 'captures', 'keep', '001.png'), 'x')
  writeFileSync(join(d, 'captures', 'gone', '000.png'), 'x')
  writeFileSync(join(d, 'captures', 'test-1', '000.png'), 'x')
  writeFileSync(join(d, 'photos', 'gone', 'a.jpg'), 'x')
  writeFileSync(join(d, 'kept', 'used.jpg'), 'x')
  writeFileSync(join(d, 'kept', 'unused.jpg'), 'x')
  writeFileSync(join(d, 'settings.json'), JSON.stringify({ schemaVersion: SCHEMA_VERSION }))
  writeFileSync(join(d, 'sessions.json'), sessionsText)
  return d
}

const session = (d: string) => ({
  id: 'keep',
  startedAt: Date.now() - 60_000,
  endedAt: Date.now(),
  activeMs: 30_000,
  plan: { boardIds: [], mode: 'classic', seconds: 30, count: 1, blocks: [], memory: { studySeconds: 1, drawSeconds: 1, attempts: 1 }, shuffle: false, rest: { enabled: false, seconds: 0 }, review: true, capture: true },
  poses: [{ imageId: 'a', imagePath: join(d, 'nowhere.png'), plannedSeconds: 30, spentMs: 30_000, skipped: false, capturePath: join(d, 'captures', 'keep', '000.png'), keptPath: join(d, 'kept', 'used.jpg'), mistakes: [], redo: false }],
  finished: true,
  reviewed: false,
  pagePhotos: []
})

test('files of deleted sessions and test captures go; everything a session uses stays', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'drawing-cleanup-'))
  const d = join(dataDir, 'data')
  seed(dataDir, JSON.stringify([session(d)]))
  const app = await electron.launch({ args: [main], env: { ...process.env, DRAWING_DATA_DIR: dataDir } })
  const page = await app.firstWindow()
  await expect(page.getByRole('button', { name: 'Practice', exact: true })).toBeVisible()
  await expect.poll(() => existsSync(join(d, 'captures', 'gone')), { timeout: 5000 }).toBe(false)
  expect(existsSync(join(d, 'captures', 'keep', '000.png'))).toBe(true)
  // Not named by the session, but in its folder: kept.
  expect(existsSync(join(d, 'captures', 'keep', '001.png'))).toBe(true)
  expect(existsSync(join(d, 'captures', 'test-1'))).toBe(false)
  expect(existsSync(join(d, 'photos', 'gone'))).toBe(false)
  expect(existsSync(join(d, 'kept', 'used.jpg'))).toBe(true)
  expect(existsSync(join(d, 'kept', 'unused.jpg'))).toBe(false)
  await app.close()
  rmSync(dataDir, { recursive: true, force: true })
})

test('a damaged sessions file deletes nothing', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'drawing-cleanup-'))
  const d = seed(dataDir, '[{"id": "keep", broken')
  const app = await electron.launch({ args: [main], env: { ...process.env, DRAWING_DATA_DIR: dataDir } })
  const page = await app.firstWindow()
  await expect(page.getByRole('button', { name: 'Practice', exact: true })).toBeVisible()
  await page.waitForTimeout(1500)
  expect(existsSync(join(d, 'captures', 'gone', '000.png'))).toBe(true)
  expect(existsSync(join(d, 'kept', 'unused.jpg'))).toBe(true)
  await app.close()
  rmSync(dataDir, { recursive: true, force: true })
})
