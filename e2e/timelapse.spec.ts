// Timelapse with real windows: what is recorded, when, and where it ends up.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionRecord } from '../src/shared/types'
import { picturesFile, readTimelapse } from '../src/shared/timelapse'
import { addFolder, folderTile } from './lib'
import { makeFixtures } from './make-fixtures'
import { DRAW, inPaint, lookAt, openPaint, STOP } from './timelapse-lib'

const TITLE = 'Untitled - Lapse Paint'
let app: ElectronApplication
let page: Page
let paint: ElectronApplication
let dataDir: string
let refsDir: string

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'drawing-lapse-'))
  refsDir = mkdtempSync(join(tmpdir(), 'refs-'))
  makeFixtures(refsDir, 3)
  app = await electron.launch({
    args: [join(__dirname, '..', 'out', 'main', 'index.js')],
    env: { ...process.env, DRAWING_DATA_DIR: dataDir, DRAWING_CANVAS_APPS: 'electron=view' }
  })
  page = await app.firstWindow()
  paint = await electron.launch({ args: [join(__dirname, 'fake-apps', 'main.js')] })
  await paint.firstWindow()
  await openPaint(paint, TITLE)
  await page.evaluate(() => {
    const w = window as unknown as { problems: string[] }
    w.problems = []
    window.api.onTimelapseProblem((m) => w.problems.push(m))
  })
  await new Promise((r) => setTimeout(r, 1000))
})

test.afterAll(async () => {
  await paint?.close().catch(() => {})
  await app?.close()
  rmSync(dataDir, { recursive: true, force: true })
})

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const begin = async (title: string, session: string, follow = true) =>
  (await page.evaluate(([t, s, f]) => window.api.beginTimelapse({ kind: 'window', window: { title: t, ...(f ? { follow: true } : {}) } }, s, { every: 0.5, size: 'window' }), [title, session, follow] as const)).path!
const end = () => page.evaluate(() => window.api.endTimelapse())
const pictures = (video: string) => readTimelapse(readFileSync(picturesFile(video), 'utf8'))!.pictures
const problems = () => page.evaluate(() => (window as unknown as { problems: string[] }).problems)

test('records the drawing, not the pause, and knows where the paper is', async () => {
  await inPaint(paint, TITLE, DRAW)
  const video = await begin(TITLE, 'lapse-a')
  await wait(3500)
  await page.evaluate(() => window.api.pauseTimelapse(true))
  const paused = pictures(video).length
  await wait(1500)
  expect(pictures(video).length).toBe(paused)
  await page.evaluate(() => window.api.pauseTimelapse(false))
  await wait(2000)
  const r = await end()
  await inPaint(paint, TITLE, STOP)
  expect(r.error).toBeUndefined()
  const list = pictures(video)
  expect(list.length).toBe(r.pictures)
  expect(r.pictures).toBeGreaterThanOrEqual(7)
  // Drawing time only: 5.5 s, not 7.
  expect(list.at(-1)!.t).toBeLessThan(6500)
  expect(list.every((p) => p.how === 'paper' && p.crop)).toBe(true)
  const c = list.at(-1)!.crop!
  const at = (x: number, y: number): [number, number] => [c.x + c.width * x, c.y + c.height * y]
  const look = await lookAt(app, video, [at(0.03, 0.5), at(0.97, 0.5), at(0.02, 0.03), [0.02, 0.5]])
  expect(look.frames).toBe(r.pictures)
  expect(look.colours).toEqual(['red', 'green', 'white', 'dark'])
})

test('nothing moves: one picture; only a panel moves: marked as such', async () => {
  const one = await begin(TITLE, 'lapse-b')
  await wait(2500)
  expect((await end()).pictures).toBe(1)
  expect(existsSync(one)).toBe(true)
  const two = await begin(TITLE, 'lapse-b')
  expect(two).not.toBe(one)
  await wait(1500)
  await inPaint(paint, TITLE, `panel.style.background='#667'`)
  await wait(1500)
  expect((await end()).pictures).toBe(2)
  expect(pictures(two)[1].still).toBe(true)
})

test('where the mouse was is kept, to paint it out later', async () => {
  const over = await paint.evaluate(async ({ BrowserWindow, screen }) => {
    const p = screen.getCursorScreenPoint()
    const w = new BrowserWindow({ x: p.x - 200, y: p.y - 200, width: 400, height: 400, frame: false, alwaysOnTop: true, title: 'Blank - Mouse Sheet', webPreferences: { backgroundThrottling: false } })
    await w.loadURL('data:text/html,<title>Blank - Mouse Sheet</title><body style="background:white">')
    return p
  })
  await wait(800)
  const video = await begin('Blank - Mouse Sheet', 'lapse-m', false)
  await wait(1500)
  const after = await paint.evaluate(({ BrowserWindow, screen }) => {
    const p = screen.getCursorScreenPoint()
    const b = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Blank - Mouse Sheet')!.getBounds()
    return { ...p, fx: (p.x - b.x) / b.width, fy: (p.y - b.y) / b.height }
  })
  await end()
  const [mx, my] = pictures(video)[0].mouse!
  await paint.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Blank - Mouse Sheet')!.close())
  test.skip(over.x !== after.x || over.y !== after.y, 'The mouse moved')
  expect(Math.abs(mx - after.fx)).toBeLessThan(0.02)
  expect(Math.abs(my - after.fy)).toBeLessThan(0.02)
})

test('a window that isn’t open: said, no file, and found once it opens', async () => {
  const video = await begin('Nowhere - Closed Thing', 'lapse-c')
  await wait(1200)
  expect((await problems()).join()).toMatch(/isn't open/)
  expect((await end()).pictures).toBe(0)
  expect(existsSync(video)).toBe(false)
  expect(existsSync(join(dataDir, 'data', 'captures', 'lapse-c'))).toBe(false)

  const late = await begin('Late - Lapse Easel', 'lapse-d')
  await wait(500)
  await openPaint(paint, 'Late - Lapse Easel', 200)
  await wait(7500)
  expect((await end()).pictures).toBeGreaterThan(0)
  expect(existsSync(late)).toBe(true)
})
