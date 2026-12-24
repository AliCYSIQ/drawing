// Timelapse looks, and getting the video out of the app.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { DEFAULT_PLAN, type PoseResult, type SessionRecord, type Settings } from '../src/shared/types'
import { picturesFile, readTimelapse } from '../src/shared/timelapse'
import { inPaint, lookAt, openPaint } from './timelapse-lib'

test.describe.configure({ mode: 'serial' })

const TITLE = 'Gesture - Share Easel'
let app: ElectronApplication
let page: Page
let paint: ElectronApplication
let dataDir: string
let clipboard: string
const videos: string[] = []

/** A made-up pointer that jumps between two places on the paper (360 × 300), for painting out. */
const SPOTS: [number, number][] = [[0.3, 0.3], [0.7, 0.7]]
const POINTER = `const q=document.createElement('div');q.style.cssText='position:absolute;width:14px;height:14px;background:#f0f;z-index:9';paper.append(q);let on=0;const go=()=>{const [x,y]=${JSON.stringify(SPOTS)}[on++%2];q.style.left=(x*360-3)+'px';q.style.top=(y*300-3)+'px'};go();setInterval(go,700)`

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const TEMP = join(tmpdir(), 'Drawing Practice videos')
const made = () => (existsSync(TEMP) ? readdirSync(TEMP) : [])
const already = new Set(made())

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'drawing-share-'))
  clipboard = join(dataDir, 'clipboard.txt')
  app = await electron.launch({
    args: [join(__dirname, '..', 'out', 'main', 'index.js')],
    env: { ...process.env, DRAWING_DATA_DIR: dataDir, DRAWING_CANVAS_APPS: 'electron=view', DRAWING_TEST_CLIPBOARD: clipboard }
  })
  page = await app.firstWindow()
  paint = await electron.launch({ args: [join(__dirname, 'fake-apps', 'main.js')] })
  await paint.firstWindow()
  await openPaint(paint, TITLE, 500)
  await inPaint(paint, TITLE, POINTER)
  await wait(800)
  for (let i = 0; i < 2; i++) {
    const r = await page.evaluate((t) => window.api.beginTimelapse({ kind: 'window', window: { title: t, follow: true } }, 'shared', { every: 0.5, size: 'window' }), TITLE)
    videos.push(r.path!)
    await wait(i ? 2500 : 4500)
    await page.evaluate(() => window.api.endTimelapse())
  }
  await page.evaluate(() => window.api.closeTimelapse())
  // A blue reference, higher than wide.
  const blue = join(dataDir, 'blue.png')
  writeFileSync(blue, Buffer.from(await app.evaluate(({ nativeImage }) => nativeImage.createFromBitmap(Buffer.alloc(300 * 400 * 4, Buffer.from([255, 0, 0, 255])), { width: 300, height: 400 }).toPNG().toString('base64')), 'base64'))
  const pose = (extra: Partial<PoseResult>): PoseResult => ({ imageId: 'blue', imagePath: blue, plannedSeconds: 5, spentMs: 5000, skipped: false, mistakes: [], redo: false, ...extra })
  const session: SessionRecord = {
    id: 'shared',
    startedAt: new Date(2026, 11, 20, 12).getTime(),
    endedAt: new Date(2026, 11, 20, 13).getTime(),
    activeMs: 10_000,
    plan: { ...DEFAULT_PLAN, mode: 'memory' },
    poses: [pose({ timelapse: [videos[0]] }), pose({ timelapse: [videos[1]], attempt: 1 })],
    finished: true,
    reviewed: true,
    pagePhotos: []
  }
  const settings = await page.evaluate(() => window.api.load<Settings>('settings'))
  await page.evaluate(([s, all]) => Promise.all([window.api.save('sessions', all), window.api.save('settings', s)]), [{ ...settings, uiScale: 1 }, [session]] as const)
  await page.reload()
  await page.getByRole('button', { name: 'History' }).click()
  await page.getByRole('button', { name: 'Watch the timelapse' }).click()
  await expect(page.getByRole('button', { name: 'Copy video' })).toBeEnabled()
})

test.afterAll(async () => {
  await paint?.close().catch(() => {})
  await app?.close()
  rmSync(dataDir, { recursive: true, force: true })
  for (const d of made()) if (!already.has(d)) rmSync(join(TEMP, d), { recursive: true, force: true })
})

const dialog = () => page.getByRole('dialog', { name: 'Timelapse' })
const look = (name: string) => dialog().getByRole('radio', { name }).click()
const one = async () => {
  await dialog().getByRole('radio', { name: 'One drawing' }).click()
  await expect(dialog().getByRole('button', { name: 'Copy video' })).toBeEnabled()
}
/** Save as…, with the answer to the save dialog given. */
async function save(name: string): Promise<string> {
  const path = join(dataDir, `${name}.mp4`)
  await app.evaluate(({ dialog: d }, p) => {
    d.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as unknown as typeof d.showSaveDialog
  }, path)
  await dialog().getByRole('button', { name: 'Save as…' }).click()
  await expect.poll(() => existsSync(path), { timeout: 20_000 }).toBe(true)
  await expect(dialog().getByRole('button', { name: 'Show in folder' })).toBeVisible()
  if (process.env.SCREENSHOTS) await page.screenshot({ path: join(process.env.SCREENSHOTS, `look-${name}.png`) })
  return path
}
const seconds = async () => parseFloat((await dialog().getByTestId('movie-time').textContent())!.split('/')[1])

test('every look: the reference and the drawing are where they belong, and the file is what was shown', async () => {
  // Opened from History, it is the whole session; here the first drawing of it.
  await expect(dialog().getByRole('radio', { name: 'Whole session' })).toHaveAttribute('aria-checked', 'true')
  await dialog().getByRole('slider').fill('0')
  await one()
  await expect(dialog().getByText('Pose 1', { exact: true })).toBeVisible()
  // Red at the drawing's left edge, green at its right; blue is the reference.
  const beside = await save('beside')
  const frames = Math.round((await seconds()) * 30)
  const a = await lookAt(app, beside, [[0.2, 0.5], [0.41, 0.5], [0.97, 0.5]])
  expect(a.colours).toEqual(['blue', 'red', 'green'])
  expect(Math.abs(a.frames - frames)).toBeLessThanOrEqual(1)

  await look('Canvas only')
  expect((await lookAt(app, await save('canvas'), [[0.03, 0.5], [0.97, 0.5], [0.5, 0.5]])).colours).toEqual(['red', 'green', 'white'])

  await look('In a corner')
  await dialog().getByLabel('Corner').selectOption('bottom-right')
  expect((await lookAt(app, await save('corner'), [[0.03, 0.5], [0.9, 0.85], [0.5, 0.1]])).colours).toEqual(['red', 'blue', 'white'])

  await look('Whole window')
  const w = await lookAt(app, await save('window'), [[0.1, 0.5], [0.98, 0.5]])
  expect(w.colours).toEqual(['blue', 'dark'])
  expect(w.width).toBeGreaterThan(w.height)
})

test('the mouse pointer is painted out', async () => {
  // Which picture has the pointer where, as the recorder would have written it down.
  const file = picturesFile(videos[0])
  const { head, pictures } = readTimelapse(readFileSync(file, 'utf8'))!
  const c = pictures[0].crop!
  const at = SPOTS.map(([x, y]) => [c.x + c.width * (x + 0.01), c.y + c.height * (y + 0.01)] as [number, number])
  const where: number[] = []
  for (let i = 0; i < pictures.length; i++) where.push((await lookAt(app, videos[0], at, i)).colours.indexOf('red'))
  expect(new Set(where)).toEqual(new Set([0, 1]))
  writeFileSync(file, [head, ...pictures.map((p, i) => ({ ...p, mouse: at[where[i]] }))].map((l) => `${JSON.stringify(l)}\n`).join(''))

  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Watch the timelapse' }).click()
  await expect(dialog().getByRole('button', { name: 'Copy video' })).toBeEnabled()
  await dialog().getByRole('slider').fill('0')
  await one()
  await look('Canvas only')
  await dialog().getByLabel('Length').selectOption('all')
  const out = await save('pointer')
  // From the first jump on (before it, no picture shows what is under the pointer) up to the finished drawing.
  const jump = where.findIndex((w) => w !== where[0])
  for (let i = jump; i < pictures.length - 1; i++) {
    expect((await lookAt(app, out, SPOTS.map(([x, y]) => [x + 0.01, y + 0.01] as [number, number]), i)).colours, `picture ${i}`).toEqual(['white', 'white'])
  }
})

test('drawn from memory: the reference comes only with the finished drawing', async () => {
  await dialog().getByLabel('Length').selectOption('auto')
  await page.getByRole('button', { name: 'Next drawing (→)' }).click()
  await expect(dialog().getByText('Pose 2, try 1')).toBeVisible()
  await look('Side by side')
  const v = await save('memory')
  expect((await lookAt(app, v, [[0.2, 0.5], [0.41, 0.5]], 0)).colours).toEqual(['dark', 'red'])
  expect((await lookAt(app, v, [[0.2, 0.5], [0.41, 0.5]])).colours).toEqual(['blue', 'red'])
})

test('the whole session: one drawing after another, each with its reference', async () => {
  await look('Whole session')
  await expect(dialog().getByRole('button', { name: 'Copy video' })).toBeEnabled()
  const v = await save('session')
  const total = await seconds()
  const { frames } = await lookAt(app, v, [])
  expect(Math.abs(frames - Math.round(total * 30))).toBeLessThanOrEqual(1)
  // The first drawing's reference shows all along; the second is from memory, so it comes at its end.
  const blue = async (frame: number) => (await lookAt(app, v, [[0.2, 0.5], [0.41, 0.5]], frame)).colours
  expect(await blue(0)).toEqual(['blue', 'red'])
  expect(await blue(frames - 1)).toEqual(['blue', 'red'])
  const seen: string[] = []
  for (let f = 0; f < frames; f += 6) seen.push((await blue(f))[0])
  const change = seen.filter((c, i) => c !== seen[i - 1])
  expect(change).toEqual(['blue', 'dark', 'blue'])
  // The name of the drawing on screen follows, and choosing one drawing takes that one.
  await dialog().getByRole('slider').fill(String(total))
  await expect(dialog().getByText('Pose 2, try 1')).toBeVisible()
  await one()
  await expect(dialog().getByText('Pose 2, try 1')).toBeVisible()
})

test('copying puts a file with a good name on the clipboard; cancelling leaves nothing', async () => {
  await dialog().getByRole('button', { name: 'Copy video' }).click()
  await expect(page.getByText(/Video copied/)).toBeVisible()
  const path = readFileSync(clipboard, 'utf8')
  expect(basename(path)).toBe('Pose 2, try 1 2026-12-20.mp4')
  expect(existsSync(path)).toBe(true)

  const before = made().length
  await dialog().getByLabel('Length').selectOption('60')
  await dialog().getByRole('button', { name: 'Copy video' }).click()
  await expect(dialog().getByText(/Making the video/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog().getByRole('button', { name: 'Copy video' })).toBeVisible()
  await expect.poll(() => made().length).toBe(before)
  // The look and length are remembered.
  await page.keyboard.press('Escape')
  await expect(dialog()).toBeHidden()
  await wait(400)
  expect((await page.evaluate(() => window.api.load<Settings>('settings')))!.movie).toMatchObject({ look: 'beside', corner: 'bottom-right', length: 60 })
})
