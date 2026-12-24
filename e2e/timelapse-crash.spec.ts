// The app is killed while recording: what was written until then still plays.
import { _electron as electron, expect, test } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { picturesFile, readTimelapse } from '../src/shared/timelapse'
import { DRAW, inPaint, lookAt, openPaint } from './timelapse-lib'

test('a crash loses at most the last seconds', async () => {
  const TITLE = 'Study - Crash Easel'
  const dataDir = mkdtempSync(join(tmpdir(), 'drawing-crash-'))
  const paint = await electron.launch({ args: [join(__dirname, 'fake-apps', 'main.js')] })
  await paint.firstWindow()
  await openPaint(paint, TITLE, 400)
  await inPaint(paint, TITLE, DRAW)
  const app = await electron.launch({
    args: [join(__dirname, '..', 'out', 'main', 'index.js')],
    env: { ...process.env, DRAWING_DATA_DIR: dataDir, DRAWING_CANVAS_APPS: 'electron=view' }
  })
  const page = await app.firstWindow()
  const { path } = await page.evaluate((t) => window.api.beginTimelapse({ kind: 'window', window: { title: t, follow: true } }, 'crash', { every: 0.5, size: 'window' }), TITLE)
  await new Promise((r) => setTimeout(r, 22_000))
  // The app itself: app.process() is only what started it.
  const pid = await app.evaluate(() => process.pid)
  const closed = app.waitForEvent('close')
  process.kill(pid, 'SIGKILL')
  await closed
  expect(existsSync(path!)).toBe(true)
  const list = readTimelapse(readFileSync(picturesFile(path!), 'utf8'))!.pictures
  const look = await lookAt(paint, path!, [])
  // Pictures up to the last safe point, 15 s in.
  expect(look.frames).toBeGreaterThanOrEqual(24)
  expect(look.frames).toBeLessThanOrEqual(list.length)
  await paint.close()
  rmSync(dataDir, { recursive: true, force: true })
})
