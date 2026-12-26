// Clip Studio capture: pick a screen rectangle once, then grab it at the end
// of each pose so review can show the drawing next to the reference.

import { BrowserWindow, desktopCapturer, ipcMain, screen } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Region } from '@shared/types'
import { boxToCrop, canvasInPicture, findCut, OFF_SCREEN_NOTE, type CanvasInfo, type Cut } from '@shared/canvas'
import { cropRect, findWindow, flatColour, type CaptureResult, type CaptureTarget, type CaptureWindow, type FoundCanvas, type WindowChoice } from '@shared/capture'
import { canAskWindows, canvasInfo } from './canvasArea'
import { log, timedSync } from './log'
import { dataDir } from './store'
import { keepWhole } from './wholePictures'

/**
 * Show a see-through window over the display under the mouse and let the user
 * drag a rectangle. The main window hides meanwhile so the canvas is visible.
 */
export function pickRegion(
  main: BrowserWindow,
  load: (w: BrowserWindow, hash: string) => void,
  preload: string
): Promise<Region | null> {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const picker = new BrowserWindow({
    ...display.bounds,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    webPreferences: { preload }
  })
  picker.setAlwaysOnTop(true, 'screen-saver')
  main.hide()
  load(picker, 'region-picker')

  return new Promise((resolve) => {
    let settled = false
    const finish = (rect: Omit<Region, 'displayId'> | null) => {
      if (settled) return
      settled = true
      ipcMain.removeListener('region:done', onDone)
      if (!picker.isDestroyed()) picker.close()
      main.show()
      if (!rect || rect.width < 20 || rect.height < 20) return resolve(null)
      resolve({ displayId: display.id, ...rect })
    }
    const onDone = (e: Electron.IpcMainEvent, rect: Omit<Region, 'displayId'> | null) => {
      if (e.sender === picker.webContents) finish(rect)
    }
    ipcMain.on('region:done', onDone)
    picker.on('closed', () => finish(null))
  })
}

export function sessionDir(sessionId: string): string {
  return dataDir('captures', sessionId.replace(/[^a-zA-Z0-9_-]/g, ''))
}

export async function captureRegion(region: Region, sessionId: string, index: number): Promise<string | null> {
  const display = screen.getAllDisplays().find((d) => d.id === region.displayId) ?? screen.getPrimaryDisplay()
  const sf = display.scaleFactor
  const size = { width: Math.round(display.size.width * sf), height: Math.round(display.size.height * sf) }
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size })
  const source = sources.find((s) => s.display_id === String(display.id)) ?? (sources.length === 1 ? sources[0] : null)
  if (!source || source.thumbnail.isEmpty()) return null

  // The thumbnail may come back at a slightly different size; scale the rectangle to it.
  const shot = source.thumbnail.getSize()
  const kx = shot.width / display.size.width
  const ky = shot.height / display.size.height
  const crop = {
    x: Math.max(0, Math.round(region.x * kx)),
    y: Math.max(0, Math.round(region.y * ky)),
    width: Math.round(region.width * kx),
    height: Math.round(region.height * ky)
  }
  crop.width = Math.min(crop.width, shot.width - crop.x)
  crop.height = Math.min(crop.height, shot.height - crop.y)
  if (crop.width <= 0 || crop.height <= 0) return null

  const dir = sessionDir(sessionId)
  await mkdir(dir, { recursive: true })
  const file = join(dir, `${String(index + 1).padStart(3, '0')}.png`)
  const png = timedSync('canvas capture encode', () => source.thumbnail.crop(crop).toPNG())
  await writeFile(file, png)
  return file
}

// ---------------------------------------------------------------------------
// A chosen window. Electron's desktopCapturer takes a window's own picture,
// so it doesn't matter which window is in front (checked: a window covered by
// another still comes back as itself). A minimized window isn't listed.

/** The app's own windows are never offered or captured. */
function ownWindowIds(): Set<string> {
  return new Set(BrowserWindow.getAllWindows().map((w) => w.getMediaSourceId()))
}

/** Thumbnails are scaled to fit this box; the biggest screen keeps a full-size window sharp. */
function fullSize(): { width: number; height: number } {
  let width = 0
  let height = 0
  for (const d of screen.getAllDisplays()) {
    width = Math.max(width, Math.round(d.size.width * d.scaleFactor))
    height = Math.max(height, Math.round(d.size.height * d.scaleFactor))
  }
  return { width: width || 1920, height: height || 1080 }
}

async function openWindows(thumbnailSize: { width: number; height: number }, icons = false) {
  const own = ownWindowIds()
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize, fetchWindowIcons: icons })
  return sources.filter((s) => !own.has(s.id) && s.name.trim() !== '')
}

/**
 * Windows gives no picture of any window while one of them doesn't answer (an
 * overlay another program just put on the screen, say). It passes in a moment,
 * so a window that is open but came back empty is asked for again.
 */
const TRIES = 3
const TRY_AGAIN_MS = 300
async function picturedWindows(size: { width: number; height: number }, find: (list: Electron.DesktopCapturerSource[]) => Electron.DesktopCapturerSource | undefined) {
  let list = await openWindows(size)
  for (let i = 1; i < TRIES && find(list)?.thumbnail.isEmpty(); i++) {
    await new Promise((r) => setTimeout(r, TRY_AGAIN_MS))
    list = await openWindows(size)
  }
  return list
}

/** Open windows to choose from, with small pictures. One without a picture right now is still listed: it is open. */
export async function listWindows(): Promise<WindowChoice[]> {
  const list = await openWindows({ width: 360, height: 240 }, true)
  return list.map((s) => ({
    id: s.id,
    title: s.name,
    ...(s.thumbnail.isEmpty() ? {} : { thumbnail: s.thumbnail.toDataURL() }),
    ...(s.appIcon && !s.appIcon.isEmpty() ? { icon: s.appIcon.toDataURL() } : {})
  }))
}

/** A big picture of one window, for choosing the part to capture. Null when it isn't open (or minimized). */
export async function windowPreview(id: string): Promise<string | null> {
  const find = (list: Electron.DesktopCapturerSource[]) => list.find((x) => x.id === id)
  const s = find(await picturedWindows({ width: 1600, height: 1200 }, find))
  return s && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : null
}

/** The chosen window's source id now, or why it can't be used. No picture is taken. */
export async function findSource(chosen: CaptureWindow): Promise<{ id: string } | { error: string }> {
  const match = findWindow((await openWindows({ width: 0, height: 0 })).map((s) => ({ id: s.id, name: s.name })), chosen)
  return 'id' in match ? { id: match.id } : { error: notFound(match.error, chosen.title) }
}

const notFound = (why: 'gone' | 'ambiguous', title: string): string =>
  why === 'ambiguous'
    ? `Several open windows look like “${title}”. Choose the window again.`
    : `The window “${title}” isn't open, or it is minimized. Open or restore it, then try again.`

/** The size to ask a window's picture in: its own size when known, so lines stay sharp. */
function pictureSize(info: CanvasInfo | null): { width: number; height: number } {
  return info && info.window.width > 0 && info.window.height > 0 ? { width: Math.round(info.window.width), height: Math.round(info.window.height) } : fullSize()
}

/** Follow the canvas: where the drawing is in this picture of the window. */
function cutFor(img: Electron.NativeImage, info: CanvasInfo | null, asked: { width: number; height: number }): Cut {
  const { width, height } = img.getSize()
  const area = info ? canvasInPicture(info, width, height, asked) : null
  return timedSync('finding the canvas', () => findCut(img.toBitmap(), width, height, area))
}

/** Get ready to follow the canvas: the first question to Windows is the slow one, so it is asked before the first pose ends. */
export async function prepareCapture(target: CaptureTarget): Promise<void> {
  if (target.kind === 'window' && target.window.follow) await canvasInfo(target.window.hint ?? 'window:0:0')
}

/** Where "Follow the canvas" would cut this window now, for the setup screen. */
export async function findCanvas(id: string): Promise<FoundCanvas | null> {
  const info = await canvasInfo(id)
  const asked = pictureSize(info)
  const find = (list: Electron.DesktopCapturerSource[]) => list.find((x) => x.id === id)
  const img = find(await picturedWindows(asked, find))?.thumbnail
  if (!img || img.isEmpty()) return null
  const { width, height } = img.getSize()
  const cut = cutFor(img, info, asked)
  return { crop: boxToCrop(cut.box, width, height), how: cut.how, ...(cut.offScreen ? { note: OFF_SCREEN_NOTE } : {}) }
}

/** Capture the chosen window (or part of it) into the session's captures. Never falls back to the screen. */
export async function captureWindow(chosen: CaptureWindow, sessionId: string, index: number): Promise<CaptureResult> {
  let askedAbout = chosen.hint
  let info = chosen.follow && askedAbout ? await canvasInfo(askedAbout) : null
  if (chosen.follow && !info && canAskWindows()) {
    // Its app was restarted (or this is the first time): find it by name first, so its picture is asked for in its own size.
    const now = findWindow((await openWindows({ width: 0, height: 0 })).map((s) => ({ id: s.id, name: s.name })), chosen)
    if ('id' in now) info = await canvasInfo((askedAbout = now.id))
  }
  const asked = pictureSize(info)
  const matchIn = (list: Electron.DesktopCapturerSource[]) => findWindow(list.map((s) => ({ id: s.id, name: s.name })), chosen)
  const sources = await picturedWindows(asked, (list) => {
    const m = matchIn(list)
    return 'id' in m ? list.find((s) => s.id === m.id) : undefined
  })
  const match = matchIn(sources)
  if ('error' in match) return { error: notFound(match.error, chosen.title) }
  const source = sources.find((s) => s.id === match.id)!
  const img = source.thumbnail
  if (img.isEmpty()) return { error: `The window “${match.title}” gave no picture. Is it minimized?`, hint: match.id, title: match.title }
  const { width, height } = img.getSize()
  // Another window than the one asked about above (its handle was used again).
  if (chosen.follow && match.id !== askedAbout) info = await canvasInfo(match.id)
  const cut = chosen.follow ? cutFor(img, info, asked) : null
  const rect = cut ? cut.box : cropRect(chosen.crop, width, height)
  const part = rect.width === width && rect.height === height ? img : img.crop(rect)
  const size = part.getSize()
  const look = flatColour(part.toBitmap(), size.width, size.height)
  if (look.flat && look.dark) return { error: `The picture of “${match.title}” came back black. Is it minimized, or hidden by Windows?`, hint: match.id, title: match.title }
  const dir = sessionDir(sessionId)
  await mkdir(dir, { recursive: true })
  const file = join(dir, `${String(index + 1).padStart(3, '0')}.png`)
  const png = timedSync('window capture encode', () => part.toPNG())
  await writeFile(file, png)
  if (cut) {
    const whole = part === img ? png : timedSync('whole window encode', () => img.toPNG())
    await keepWhole(file, whole, boxToCrop(cut.box, width, height))
    return { path: file, hint: match.id, title: match.title, how: cut.how, ...(cut.offScreen ? { note: OFF_SCREEN_NOTE } : {}) }
  }
  return { path: file, hint: match.id, title: match.title }
}

/** Capture what the setup says: the chosen window, or the older fixed screen area. */
export async function capture(target: CaptureTarget, sessionId: string, index: number): Promise<CaptureResult> {
  const r = await take(target, sessionId, index)
  // A drawing missing from Review should be explained somewhere after its message is gone.
  if (r.error) log('warn', `Canvas capture ${index + 1}: ${r.error}`)
  return r
}

async function take(target: CaptureTarget, sessionId: string, index: number): Promise<CaptureResult> {
  try {
    if (target.kind === 'window') return await captureWindow(target.window, sessionId, index)
    const path = await captureRegion(target.region, sessionId, index)
    return path ? { path } : { error: 'The screen area could not be captured. Pick it again in Settings.' }
  } catch (err) {
    return { error: `The capture failed: ${(err as Error).message}` }
  }
}
