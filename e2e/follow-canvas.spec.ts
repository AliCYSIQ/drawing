// "Follow the canvas" with real windows: a stand-in paint program whose panels
// open and close. The capture must be the paper each time, whatever the layout.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { CaptureResult, CaptureWindow, Crop } from '../src/shared/capture'

let app: ElectronApplication
let page: Page
let dataDir: string
let paint: ElectronApplication

/** Panels around a canvas area with id "view" (like Moko), a paper with a red left edge and a green right edge. */
const PAINT = (view: string) => `<body style="margin:0;background:#1a1b1a;overflow:hidden">
<div id="left" style="position:fixed;left:0;top:0;bottom:0;width:300px;background:#1f2020"></div>
<div id="${view}" role="img" aria-label="Painting canvas" style="position:fixed;left:300px;top:40px;right:200px;bottom:20px;background:#262629;overflow:hidden">
<div id="paper" style="position:absolute;left:30px;top:40px;width:360px;height:300px;background:#fefefe">
<div style="position:absolute;left:0;top:50px;width:20px;height:200px;background:#f00"></div>
<div style="position:absolute;right:0;top:50px;width:20px;height:200px;background:#0c0"></div>
<div style="position:absolute;left:100px;top:100px;width:120px;height:90px;border:4px solid #000;border-radius:50%"></div>
</div></div></body>`

const FRAMED = 'Untitled - Follow Paint'
const FRAMELESS = 'Sheet - Bare Studio'
const UNKNOWN = 'Board - Other Tool'

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'drawing-follow-'))
  app = await electron.launch({
    args: [join(__dirname, '..', 'out', 'main', 'index.js')],
    env: { ...process.env, DRAWING_DATA_DIR: dataDir, DRAWING_CANVAS_APPS: 'electron=view' }
  })
  page = await app.firstWindow()
  paint = await electron.launch({ args: [join(__dirname, 'fake-apps', 'main.js')] })
  await paint.firstWindow()
  await paint.evaluate(
    async ({ BrowserWindow }, list) => {
      for (const { title, html, frame } of list) {
        const w = new BrowserWindow({ x: 60, y: 60, width: 1100, height: 640, title, frame, webPreferences: { backgroundThrottling: false } })
        await w.loadURL(`data:text/html,<title>${title}</title>${encodeURIComponent(html)}`)
      }
    },
    [
      { title: FRAMED, html: PAINT('view'), frame: true },
      { title: FRAMELESS, html: PAINT('view'), frame: false },
      { title: UNKNOWN, html: PAINT('stage'), frame: true }
    ]
  )
  await new Promise((r) => setTimeout(r, 1500))
})

test.afterAll(async () => {
  await paint?.close().catch(() => {})
  await app?.close()
  rmSync(dataDir, { recursive: true, force: true })
})

const capture = (target: CaptureWindow, index: number): Promise<CaptureResult> =>
  page.evaluate(([w, i]) => window.api.capture({ kind: 'window', window: w }, 'follow-test', i), [target, index] as const)

/** Move things inside a paint window: CSS per element id. */
const layout = (title: string, css: Record<string, string>) =>
  paint.evaluate(
    async ({ BrowserWindow }, [t, c]) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === t)!
      await w.webContents.executeJavaScript(`for (const [id, s] of Object.entries(${JSON.stringify(c)})) document.getElementById(id).style.cssText += ';' + s`)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 700))
    },
    [title, css] as const
  )

/** Size, and the colours just inside the left and right edge and the corners. */
const look = (path: string) =>
  app.evaluate(({ nativeImage }, p) => {
    const img = nativeImage.createFromPath(p)
    const { width, height } = img.getSize()
    const b = img.toBitmap()
    const at = (x: number, y: number) => {
      const o = (Math.round(y) * width + Math.round(x)) * 4
      const [r, g, bl] = [b[o + 2], b[o + 1], b[o]]
      return r > 200 && g > 200 && bl > 200 ? 'white' : r > 180 && g < 90 ? 'red' : g > 150 && r < 120 ? 'green' : 'dark'
    }
    return { width, height, left: at(9, height / 2), right: at(width - 10, height / 2), corner: at(6, 6), corner2: at(width - 7, height - 7) }
  }, path)

const PAPER = { left: 'red', right: 'green', corner: 'white', corner2: 'white' }

async function isThePaper(r: CaptureResult, width: number, height: number) {
  expect(r.error).toBeUndefined()
  expect(r.how).toBe('paper')
  const l = await look(r.path!)
  expect(l).toMatchObject(PAPER)
  // Within a few percent: a window's picture can be scaled a little.
  expect(Math.abs(l.width / width - 1)).toBeLessThan(0.04)
  expect(Math.abs(l.height / height - 1)).toBeLessThan(0.04)
}

for (const title of [FRAMED, FRAMELESS]) {
  test(`${title}: the capture is the paper with panels open, closed and moved`, async () => {
    const at = title === FRAMED ? 0 : 10
    await isThePaper(await capture({ title, follow: true }, at), 360, 300)
    // The left panel closes: the canvas grows to the left, and so does the paper.
    await layout(title, { left: 'width:40px', view: 'left:40px', paper: 'width:700px;left:60px' })
    await isThePaper(await capture({ title, follow: true }, at + 1), 700, 300)
    // A fixed part, as before, is not touched by any of this.
    const part = await capture({ title, crop: { x: 0, y: 0, width: 0.5, height: 0.5 } }, at + 2)
    expect(part.how).toBeUndefined()
    // A panel opens at the bottom and the right one is gone.
    await layout(title, { view: 'right:0;bottom:180px', paper: 'top:20px;height:320px' })
    await isThePaper(await capture({ title, follow: true }, at + 3), 700, 320)
  })
}

test('paper that goes on behind a panel: captured, with a note', async () => {
  await layout(FRAMELESS, { paper: 'width:3000px' })
  const r = await capture({ title: FRAMELESS, follow: true }, 20)
  expect(r.how).toBe('paper')
  expect(r.note).toMatch(/off screen/)
  expect((await look(r.path!)).left).toBe('red')
  await layout(FRAMELESS, { paper: 'width:700px' })
})

test('a turned canvas: the whole canvas area is kept, without the panels', async () => {
  await layout(FRAMELESS, { paper: 'transform:rotate(20deg)' })
  const r = await capture({ title: FRAMELESS, follow: true }, 21)
  expect(r).toMatchObject({ how: 'area' })
  const l = await look(r.path!)
  expect(Math.abs(l.width / 1060 - 1)).toBeLessThan(0.04)
  await layout(FRAMELESS, { paper: 'transform:none' })
})

test('an app that doesn’t say where its canvas is: the paper is found in the picture', async () => {
  await isThePaper(await capture({ title: UNKNOWN, follow: true }, 22), 360, 300)
})

test('the whole window is kept, a capture can be cut again, and deleting it removes everything', async () => {
  const r = await capture({ title: FRAMED, follow: true }, 30)
  const whole = (await page.evaluate((p) => window.api.wholePicture(p), r.path!))!
  expect(whole.crop.width).toBeLessThan(1)
  const again = (await page.evaluate(([p, c]) => window.api.cutAgain(p, c), [r.path!, { x: 0, y: 0, width: 1, height: 1 } as Crop] as const))!
  expect(again).not.toBe(r.path)
  expect((await look(again)).width).toBeGreaterThan((await look(r.path!)).width)
  // The session's folder goes with its last file.
  const files = () => (existsSync(dirname(r.path!)) ? readdirSync(dirname(r.path!)) : []).filter((f) => f.startsWith('031'))
  await page.evaluate((p) => window.api.deleteSessionFile(p), r.path!)
  // The new cut still needs the whole window.
  expect(files()).toEqual(['031-c1.png', '031.window.json', '031.window.png'])
  await page.evaluate((p) => window.api.deleteSessionFile(p), again)
  expect(files()).toEqual([])
  // Only the app's own captures can be cut or looked up.
  expect(await page.evaluate(() => window.api.wholePicture('C:\\Windows\\001.png'))).toBeNull()
})

test('choosing it in Settings, a free drawing capture, and fixing its crop in review', async () => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Choose window…' }).click()
  const picker = page.getByRole('dialog', { name: 'Choose a window to capture' })
  await picker.getByRole('button', { name: FRAMED }).click()
  await expect(picker.getByRole('radio', { name: 'Follow the canvas (automatic)' })).toBeChecked()
  await expect(picker.getByRole('radio', { name: 'The whole window' })).toBeVisible()
  await expect(picker.getByRole('radio', { name: /Part of it/ })).toBeVisible()
  await expect(picker.getByText('Found your paper')).toBeVisible({ timeout: 15_000 })
  await picker.getByRole('button', { name: 'Use this' }).click()
  await expect(page.getByText(`The canvas in “${FRAMED}”, found again`)).toBeVisible()

  await page.getByRole('button', { name: 'Practice', exact: true }).click()
  await page.getByRole('radio', { name: 'Free drawing' }).click()
  const toggle = page.getByRole('switch', { name: /Capture my canvas/ })
  if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click()
  await page.getByRole('button', { name: 'Start free drawing' }).click()
  await page.waitForTimeout(3500)
  await page.getByRole('button', { name: 'End and save' }).click()
  const dialog = page.getByRole('dialog', { name: 'Your canvas at the end' })
  await expect(dialog.getByText('Found your paper')).toBeVisible({ timeout: 15_000 })
  await dialog.getByRole('button', { name: 'Keep it' }).click()

  const drawing = async () => {
    await page.waitForTimeout(400)
    return (await page.evaluate(() => window.api.load<{ drawings: string[] }[]>('sessions')))!.at(-1)!.drawings[0]
  }
  const before = await drawing()
  await page.getByRole('button', { name: 'Fix the crop' }).click()
  const fix = page.getByRole('dialog', { name: 'Fix the crop' })
  await fix.getByRole('button', { name: 'Whole window' }).click()
  await fix.getByRole('button', { name: 'Use this part' }).click()
  await expect(page.getByText('The capture is cut again.')).toBeVisible()
  const after = await drawing()
  expect(after).toMatch(/-c1\.png$/)
  expect((await look(after)).width).toBeGreaterThan((await look(before)).width)
  await page.getByRole('button', { name: 'Undo' }).click()
  expect(await drawing()).toBe(before)
  // Once Undo is gone, the cut that isn't used goes.
  await expect.poll(() => existsSync(after), { timeout: 15_000 }).toBe(false)
  expect(existsSync(before)).toBe(true)
})
