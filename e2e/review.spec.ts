import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addFolder } from './lib'
import { makeFixtures } from './make-fixtures'

let app: ElectronApplication
let page: Page
let dataDir: string
let refsDir: string
let photo: string

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'drawing-review-'))
  refsDir = mkdtempSync(join(tmpdir(), 'drawing-refs-'))
  makeFixtures(refsDir, 3)
  photo = makeFixtures(mkdtempSync(join(tmpdir(), 'drawing-photo-')), 1)[0]
  app = await electron.launch({
    args: [join(__dirname, '..', 'out', 'main', 'index.js')],
    env: { ...process.env, DRAWING_DATA_DIR: dataDir }
  })
  page = await app.firstWindow()
  // Dialogs can't be clicked in a test: folders answer with the fixtures, files with the "photo".
  // The canvas area is a fixed rectangle instead of the drag-to-pick window.
  await app.evaluate(({ dialog, ipcMain, screen }, { dir, file }) => {
    dialog.showOpenDialog = (async (_w: unknown, o: Electron.OpenDialogOptions) => ({
      canceled: false,
      filePaths: o.properties?.includes('openDirectory') ? [dir] : [file]
    })) as typeof dialog.showOpenDialog
    const d = screen.getPrimaryDisplay()
    ipcMain.removeHandler('capture:pickRegion')
    ipcMain.handle('capture:pickRegion', () => ({ displayId: d.id, x: 0, y: 0, width: 300, height: 400 }))
  }, { dir: refsDir, file: photo })
  await page.getByRole('button', { name: 'Library' }).click()
  await addFolder(page)
  await expect(page.getByText(/Added 3 images/)).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  rmSync(dataDir, { recursive: true, force: true })
  rmSync(refsDir, { recursive: true, force: true })
})

async function shortSession(capture: boolean) {
  await page.getByRole('button', { name: 'Practice', exact: true }).click()
  await page.getByRole('radio', { name: 'Classic' }).click()
  await page.getByRole('spinbutton', { name: 'Custom seconds' }).fill('2')
  await page.getByRole('spinbutton', { name: 'Number of poses' }).fill('2')
  const toggle = page.getByRole('switch', { name: /Capture my canvas/ })
  if ((await toggle.getAttribute('aria-checked')) !== String(capture)) await toggle.click()
  // The test answers the screen-area picker itself (a window choice is tested in capture.spec.ts).
  if (capture && (await page.getByRole('button', { name: 'or use a fixed screen area' }).count())) {
    await page.getByRole('button', { name: 'or use a fixed screen area' }).click()
  }
  await page.getByRole('button', { name: 'Start drawing' }).click()
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible({ timeout: 15_000 })
  // The time each pose had shows under the title.
  await expect(page.getByTestId('pose-time')).toHaveText(', 2s per pose')
}

// Collections are saved 250 ms after a change; read after that.
const savedPose = async () => {
  await page.waitForTimeout(400)
  const pose = await page.evaluate(async () => {
    const sessions = (await window.api.load<{ id: string; poses: { photos?: string[]; marks?: Record<string, unknown[]> }[] }[]>('sessions'))!
    const last = sessions[sessions.length - 1]
    // Marks are saved in their own file per session (data/marks), one list per stroke.
    const files = (await window.api.loadMarks()) as Record<string, { poses: Record<string, Record<string, unknown[]>> }>
    const own = files[last.id.replace(/[^a-zA-Z0-9_-]/g, '')]?.poses['0'] ?? {}
    if (last.poses[0].marks) throw new Error('marks were saved inside sessions.json')
    return { ...last.poses[0], marks: own }
  })
  // A cleared list leaves no entry in the file; read it as no strokes.
  return { ...pose, marks: new Proxy(pose.marks, { get: (t, k: string) => t[k] ?? [] }) }
}

test('with a canvas capture, an added photo still shows (and can be switched to)', async () => {
  await shortSession(true)
  await expect(page.locator('figcaption', { hasText: /^Canvas capture$/ })).toBeVisible()
  await page.getByRole('button', { name: 'Add photo of this drawing' }).click()
  // Both images are offered, and the new photo is the one shown.
  await expect(page.getByRole('tab', { name: 'Canvas capture' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Photo' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('figcaption', { hasText: /^Photo$/ })).toBeVisible()
  await page.getByRole('radio', { name: 'Overlay' }).click()
  await expect(page.getByText('Drag your drawing to line it up')).toBeVisible()

  // Rename: double-click the tab, type, Enter. The name is saved with the session.
  await page.getByRole('tab', { name: 'Photo' }).dblclick()
  await page.getByRole('textbox', { name: 'New name for Photo' }).fill('Sketchbook')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'Sketchbook' })).toBeVisible()

  // Remove with the × on the tab: it asks first, and Undo brings it back.
  await page.getByRole('tab', { name: 'Sketchbook' }).hover()
  await page.getByRole('button', { name: 'Remove Sketchbook' }).click()
  const confirm = page.getByRole('dialog', { name: 'Remove image' })
  await confirm.getByRole('button', { name: 'Keep it' }).click()
  await expect(page.getByRole('tab', { name: 'Sketchbook' })).toBeVisible()
  await page.getByRole('tab', { name: 'Sketchbook' }).hover()
  await page.getByRole('button', { name: 'Remove Sketchbook' }).click()
  await confirm.getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByRole('tab', { name: 'Sketchbook' })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'Canvas capture' })).toHaveAttribute('aria-selected', 'true')
  expect((await savedPose()).photos ?? []).toHaveLength(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('tab', { name: 'Sketchbook' })).toBeVisible()
  expect((await savedPose()).photos).toHaveLength(1)

  await page.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Finish' }).click()
})

test('with only a photo, side by side, overlay and the pen work', async () => {
  await shortSession(false)
  // No drawing yet: a drop area instead of compare tools.
  await expect(page.getByText(/Drop a photo of this drawing here/)).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Side by side' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Add photo of this drawing' }).click()
  await expect(page.getByRole('radio', { name: 'Side by side' })).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Overlay' })).toBeVisible()
  expect((await savedPose()).photos).toHaveLength(1)

  // Pen: M turns it on, a drag draws a mark, Ctrl+Z undoes it.
  await page.keyboard.press('m')
  await expect(page.getByRole('button', { name: 'Marking' })).toBeVisible()
  // The reference is the first canvas, your drawing the last.
  const stroke = async (canvas: ReturnType<typeof page.locator>) => {
    const box = (await canvas.boundingBox())!
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 8 })
    await page.mouse.up()
  }
  await stroke(page.locator('canvas').last())
  const marked = await savedPose()
  const photoPath = marked.photos![0]
  expect(marked.marks?.[photoPath]).toHaveLength(1)
  await page.keyboard.press('Control+z')
  expect((await savedPose()).marks?.[photoPath]).toHaveLength(0)

  // The reference can be marked too.
  await stroke(page.locator('canvas').first())
  expect((await savedPose()).marks?.['@reference']).toHaveLength(1)

  // Side by side gets a mark on the drawing again, to check the layouts stay apart.
  await stroke(page.locator('canvas').last())
  expect((await savedPose()).marks?.[photoPath]).toHaveLength(1)

  // Overlay: marks go on your drawing, kept apart from the side-by-side ones.
  const overlayKey = `@overlay:${photoPath}`
  await page.getByRole('radio', { name: 'Overlay' }).click()
  await expect(page.getByText(/Draw to mark/)).toBeVisible()
  await stroke(page.locator('canvas').last())
  expect((await savedPose()).marks?.[overlayKey]).toHaveLength(1)
  expect((await savedPose()).marks?.[photoPath]).toHaveLength(1)
  // Clearing in overlay leaves side by side alone.
  await page.getByRole('button', { name: 'Clear marks' }).click()
  let after = await savedPose()
  expect(after.marks?.[overlayKey]).toHaveLength(0)
  expect(after.marks?.[photoPath]).toHaveLength(1)
  expect(after.marks?.['@reference']).toHaveLength(1)
  await page.getByRole('button', { name: 'Undo', exact: true }).last().click()
  expect((await savedPose()).marks?.[overlayKey]).toHaveLength(1)
  await page.getByRole('radio', { name: 'Side by side' }).click()

  // In side by side, one Clear for the reference and this drawing, with Undo; overlay keeps its marks.
  await page.getByRole('button', { name: 'Clear marks' }).click()
  after = await savedPose()
  expect(after.marks?.['@reference']).toHaveLength(0)
  expect(after.marks?.[photoPath]).toHaveLength(0)
  expect(after.marks?.[overlayKey]).toHaveLength(1)
  await page.getByRole('button', { name: 'Undo', exact: true }).last().click()
  after = await savedPose()
  expect(after.marks?.['@reference']).toHaveLength(1)
  expect(after.marks?.[photoPath]).toHaveLength(1)

  // With the pen off, the marks stay but dragging no longer draws.
  await page.keyboard.press('m')
  await expect(page.getByRole('button', { name: 'Mark', exact: true })).toBeVisible()
})

test('Done shows a summary of what was tagged', async () => {
  await page.getByRole('button', { name: 'Tilt' }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('dialog', { name: 'Review summary' })).toBeVisible()
  await expect(page.getByRole('dialog').getByText('Tilt')).toBeVisible()
  await page.getByRole('button', { name: 'Finish' }).click()
  await expect(page.getByRole('heading', { name: 'What do you want to draw?' })).toBeVisible()
})
