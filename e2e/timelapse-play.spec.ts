// Timelapses from the user's side: turning them on, drawing, watching.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionRecord, Settings } from '../src/shared/types'
import { DEFAULT_PLAN } from '../src/shared/types'
import { picturesFile, readTimelapse } from '../src/shared/timelapse'
import { addFolder } from './lib'
import { makeFixtures } from './make-fixtures'
import { DRAW, inPaint, lookAt, openPaint } from './timelapse-lib'

const TITLE = 'Portrait - Watch Atelier'
// Each test goes on from the one before.
test.describe.configure({ mode: 'serial' })

let app: ElectronApplication
let page: Page
let paint: ElectronApplication
let dataDir: string
let refsDir: string

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'drawing-watch-'))
  refsDir = mkdtempSync(join(tmpdir(), 'refs-'))
  makeFixtures(refsDir, 3)
  app = await electron.launch({
    args: [join(__dirname, '..', 'out', 'main', 'index.js')],
    env: { ...process.env, DRAWING_DATA_DIR: dataDir, DRAWING_CANVAS_APPS: 'electron=view' }
  })
  page = await app.firstWindow()
  paint = await electron.launch({ args: [join(__dirname, 'fake-apps', 'main.js')] })
  await paint.firstWindow()
  await openPaint(paint, TITLE, 300)
  await inPaint(paint, TITLE, DRAW)
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog
  }, refsDir)
  await page.getByRole('button', { name: 'Library' }).click()
  await addFolder(page)
  await expect(page.getByText(/Added 3 images/)).toBeVisible()
})

test.afterAll(async () => {
  await paint?.close().catch(() => {})
  await app?.close()
  for (const d of [dataDir, refsDir]) rmSync(d, { recursive: true, force: true })
})

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const pictures = (video: string) => readTimelapse(readFileSync(picturesFile(video), 'utf8'))!.pictures
const settings = async () => {
  await wait(400)
  return (await page.evaluate(() => window.api.load<Settings>('settings')))!
}
const change = async (patch: Partial<Settings>) => {
  await page.evaluate((s) => window.api.save('settings', s), { ...(await settings()), ...patch })
  await page.reload()
}
const lastSession = async () => {
  await wait(500)
  return (await page.evaluate(() => window.api.load<SessionRecord[]>('sessions')))!.at(-1)!
}
const dialog = () => page.getByRole('dialog', { name: 'Timelapse' })
/** Colours on the player's canvas, at points given as fractions. */
const onScreen = (points: [number, number][]) =>
  dialog()
    .locator('canvas')
    .evaluate((c: HTMLCanvasElement, at) => {
      const x = c.getContext('2d')!
      return at.map(([px, py]) => {
        const [r, g, b] = x.getImageData(Math.floor(px * c.width), Math.floor(py * c.height), 1, 1).data
        return r > 200 && g > 200 && b > 200 ? 'white' : r > 170 && g < 90 ? 'red' : g > 140 && r < 120 ? 'green' : 'dark'
      })
    }, points)
const PAPER: [number, number][] = [[0.03, 0.5], [0.97, 0.5], [0.02, 0.03]]
const time = async () => parseFloat((await dialog().getByTestId('movie-time').textContent())!)

test('turning it on in Settings: says when a window is missing, keeps the choices', async () => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('switch', { name: /Record a timelapse/ }).click()
  await expect(page.getByText(/Nothing is recorded yet/)).toBeVisible()
  await page.getByLabel('Picture every').selectOption('0.5')
  await page.getByRole('radiogroup', { name: 'Resolution' }).getByRole('radio', { name: '1080p' }).click()
  expect((await settings()).timelapse).toEqual({ on: true, every: 0.5, size: '1080p' })
  await change({ uiScale: 1, captureWindow: { title: TITLE, follow: true }, movie: { look: 'canvas', corner: 'top-right', length: 'auto', skipZoomedIn: false } })
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('switch', { name: /Record a timelapse/ })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByText(/Nothing is recorded yet/)).toBeHidden()
})

test('a session: each pose has its own video, and Review plays it', async () => {
  const library = (await page.evaluate(() => window.api.load<{ folders: { id: string }[] }>('library')))!
  await change({ lastPlan: { ...DEFAULT_PLAN, folderIds: [library.folders[0].id], seconds: 4, count: 2, review: true } })
  await page.getByRole('button', { name: 'Practice', exact: true }).click()
  await page.getByRole('button', { name: 'Start drawing' }).click()
  const watch = page.getByRole('button', { name: 'Watch the timelapse' })
  await expect(watch).toBeVisible({ timeout: 20_000 })
  // The recorder has closed.
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
  const saved = await lastSession()
  const videos = saved.poses.flatMap((p) => p.timelapse ?? [])
  expect(new Set(videos).size).toBe(2)
  for (const v of videos) {
    expect(pictures(v).length).toBeGreaterThanOrEqual(4)
    expect((await lookAt(app, v, [])).frames).toBe(pictures(v).length)
  }
  expect(readdirSync(join(dataDir, 'data', 'captures', saved.id)).length).toBe(4)

  await watch.click()
  await expect.poll(time).toBeGreaterThan(0.3)
  expect(await onScreen(PAPER)).toEqual(['red', 'green', 'white'])
  await page.keyboard.press(' ')
  const stopped = await time()
  await wait(300)
  expect(await time()).toBe(stopped)
  await page.keyboard.press('ArrowRight')
  await expect(dialog().getByText('Pose 2')).toBeVisible()
  await expect.poll(time).toBeGreaterThan(0)
  // To the end, then back to the start.
  await dialog().getByRole('slider').fill('0')
  await expect.poll(() => onScreen(PAPER)).toEqual(['red', 'green', 'white'])
  if (process.env.SCREENSHOTS) await page.screenshot({ path: join(process.env.SCREENSHOTS, 'timelapse-play.png') })
  await page.keyboard.press('Escape')
  await expect(dialog()).toBeHidden()
  // The arrow didn't reach Review behind it.
  await expect(page.getByText('Pose 1 of 2')).toBeVisible()
})

test('memory mode and free drawing have theirs too', async () => {
  const s = await settings()
  await change({ lastPlan: { ...s.lastPlan!, mode: 'memory', count: 1, memory: { studySeconds: 1, drawSeconds: 4, attempts: 1 }, review: false } })
  await page.getByRole('button', { name: 'Practice', exact: true }).click()
  await page.getByRole('button', { name: 'Start drawing' }).click()
  await wait(6500)
  await page.keyboard.press('Escape')
  await expect.poll(async () => (await lastSession()).plan.mode, { timeout: 10_000 }).toBe('memory')
  const memory = await lastSession()
  expect(memory.poses.length).toBe(1)
  expect(pictures(memory.poses[0].timelapse![0]).length).toBeGreaterThanOrEqual(4)

  await page.getByRole('button', { name: 'Practice', exact: true }).click()
  await page.getByRole('radio', { name: /Free/ }).click()
  await page.getByRole('button', { name: /^Start/ }).click()
  await wait(4500)
  await page.getByRole('button', { name: 'End and save' }).click()
  await page.getByRole('button', { name: 'Watch the timelapse' }).click()
  await expect.poll(time).toBeGreaterThan(0.3)
  expect(await onScreen(PAPER)).toEqual(['red', 'green', 'white'])
  await page.keyboard.press('Escape')
})

test('History: the filter and the play button; a video that is gone says so', async () => {
  await page.getByRole('button', { name: 'History' }).click()
  await page.getByRole('button', { name: 'Timelapse', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Watch the timelapse' })).toHaveCount(3)
  // A session of two poses plays from the first to the last.
  await page.getByRole('button', { name: 'Watch the timelapse' }).last().click()
  await expect(dialog().getByText('Pose 1', { exact: true })).toBeVisible()
  await expect(dialog().getByText('Pose 2', { exact: true })).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Watch the timelapse' }).first().click()
  await expect.poll(time).toBeGreaterThan(0)
  await page.keyboard.press('Escape')
  const video = (await lastSession()).timelapse![0]
  renameSync(video, `${video}.away`)
  await page.getByRole('button', { name: 'Watch the timelapse' }).first().click()
  await expect(dialog().getByRole('alert')).toHaveText(/isn’t there any more/)
  await page.keyboard.press('Escape')
  renameSync(`${video}.away`, video)
})

test('a backup can leave the videos out', async () => {
  const zips = [join(dataDir, 'all.zip'), join(dataDir, 'small.zip')]
  const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
  const counts: number[] = []
  for (const [i, zip] of zips.entries()) {
    await app.evaluate(({ dialog: d }, p) => {
      d.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof d.showSaveDialog
    }, zip)
    await page.evaluate((all) => window.api.exportBackup(all), i === 0)
    const list = execFileSync(tar, ['-tf', zip]).toString()
    expect(list).toContain('sessions.json')
    counts.push(list.split('\n').filter((l) => l.includes('timelapse-')).length)
  }
  expect(counts[0]).toBeGreaterThan(0)
  expect(counts[1]).toBe(0)
})
