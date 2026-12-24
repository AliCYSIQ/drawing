// Timelapse, the main process's side: it opens the hidden page that records
// (src/renderer/recorder), tells it when to begin, pause and end, and writes
// what it sends to the session's folder. See src/shared/timelapse.ts.

import { BrowserWindow, ipcMain, screen } from 'electron'
import { appendFile, mkdir, open, readdir, readFile, rm, stat, rmdir, type FileHandle } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { CaptureTarget, CaptureWindow } from '@shared/capture'
import { picturesFile, readTimelapse, type RecorderCommand, type TimelapseHead, type TimelapseOptions, type TimelapsePicture, type TimelapseResult } from '@shared/timelapse'
import { canvasInfo } from './canvasArea'
import { findSource, sessionDir } from './capture'
import { log } from './log'

const ANSWER_MS = 15_000

interface Job {
  video: string
  window: CaptureWindow
  handle?: FileHandle
}

let page: BrowserWindow | null = null
let ready: Promise<void> | null = null
let job: Job | null = null
let tell: (problem: string) => void = () => {}
let load: (w: BrowserWindow) => void = () => {}
let preload = ''

let next = 1
const waiting = new Map<number, (r: TimelapseResult) => void>()

/** Commands go one after another, so a new recording never mixes with the one before it. */
let queue: Promise<unknown> = Promise.resolve()
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => {})
  return run
}

function openPage(): Promise<void> {
  if (page && ready) return ready
  const w = new BrowserWindow({ show: false, width: 200, height: 100, skipTaskbar: true, focusable: false, webPreferences: { preload, backgroundThrottling: false } })
  page = w
  ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('The recorder didn’t start.'))
      if (!w.isDestroyed()) w.destroy()
    }, 10_000)
    const onReady = (e: Electron.IpcMainEvent) => {
      if (e.sender !== w.webContents) return
      clearTimeout(timer)
      ipcMain.removeListener('recorder:ready', onReady)
      resolve()
    }
    ipcMain.on('recorder:ready', onReady)
    w.once('closed', () => {
      clearTimeout(timer)
      ipcMain.removeListener('recorder:ready', onReady)
      reject(new Error('The recorder was closed.'))
    })
  })
  ready.catch(() => {})
  const gone = (why: string) => {
    if (page !== w) return
    page = null
    ready = null
    for (const done of [...waiting.values()]) done({ pictures: 0, error: why })
    waiting.clear()
  }
  w.webContents.on('render-process-gone', (_e, d) => {
    log('error', `Timelapse recorder gone: ${d.reason}`)
    gone('The recorder stopped working.')
    if (!w.isDestroyed()) w.destroy()
  })
  w.on('closed', () => gone('The recorder was closed.'))
  load(w)
  return ready
}

async function command(c: RecorderCommand): Promise<TimelapseResult> {
  const w = page
  if (!w) return { pictures: 0, error: 'The recorder isn’t running.' }
  const n = next++
  return new Promise((resolve) => {
    // A recorder that hangs must not hold up the next one: it is closed, and what it wrote stays.
    const timer = setTimeout(() => {
      log('error', `Timelapse recorder didn’t answer (${c.do})`)
      if (!w.isDestroyed()) w.destroy()
    }, ANSWER_MS)
    waiting.set(n, (r) => {
      clearTimeout(timer)
      resolve(r)
    })
    w.webContents.send('recorder:command', n, c)
  })
}

const fromPage = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => !!page && e.sender === page.webContents

export function attachTimelapse(opts: { load: (w: BrowserWindow) => void; preload: string; onProblem: (message: string) => void }): void {
  load = opts.load
  preload = opts.preload
  tell = opts.onProblem
  ipcMain.on('recorder:done', (e, n: number, r?: TimelapseResult) => {
    if (!fromPage(e)) return
    const done = waiting.get(n)
    waiting.delete(n)
    done?.(r ?? { pictures: 0 })
  })
  ipcMain.on('recorder:problem', (e, message: unknown) => {
    if (!fromPage(e)) return
    log('warn', `Timelapse: ${String(message).slice(0, 500)}`)
    tell(String(message))
  })
  ipcMain.handle('recorder:source', async (e) => {
    if (!fromPage(e) || !job) return { error: 'Nothing is being recorded.' }
    const found = await findSource(job.window)
    if ('id' in found) job.window = { ...job.window, hint: found.id }
    return found
  })
  ipcMain.handle('recorder:canvas', (e, id: string) => (fromPage(e) ? canvasInfo(String(id)) : null))
  ipcMain.handle('recorder:mouse', () => screen.dipToScreenPoint(screen.getCursorScreenPoint()))
  ipcMain.handle('recorder:video', async (e, data: Uint8Array, position: number) => {
    if (!fromPage(e) || !job) return
    job.handle ??= await open(job.video, 'w')
    await job.handle.write(data, 0, data.byteLength, position)
  })
  ipcMain.handle('recorder:line', async (e, line: unknown) => {
    if (fromPage(e) && job) await appendFile(picturesFile(job.video), `${JSON.stringify(line)}\n`, 'utf8')
  })
}

async function freeName(dir: string): Promise<string> {
  const used = (await readdir(dir)).map((f) => Number(/^timelapse-(\d+)\./.exec(f)?.[1] ?? 0))
  return join(dir, `timelapse-${String(Math.max(0, ...used) + 1).padStart(3, '0')}.mp4`)
}

/** Start recording the chosen window. Answers with the file at once; what goes wrong later is told with onProblem. */
export function beginTimelapse(target: CaptureTarget, sessionId: string, options: TimelapseOptions): Promise<{ path?: string; error?: string }> {
  return inTurn(async () => {
    if (target.kind !== 'window') return { error: 'A timelapse needs a chosen window. Choose one in Settings.' }
    if (job) await finish()
    const dir = sessionDir(sessionId)
    await mkdir(dir, { recursive: true })
    const video = await freeName(dir)
    // The name is taken from now on, also by a recording that never gets a picture.
    job = { video, window: target.window }
    const { follow, crop } = target.window
    void inTurn(async () => {
      try {
        await openPage()
        const r = await command({ do: 'begin', options, follow: !!follow, ...(crop && !follow ? { crop } : {}) })
        if (r.error) tell(r.error)
      } catch (err) {
        log('error', `Timelapse: ${(err as Error).message}`)
        tell((err as Error).message)
      }
    })
    return { path: video }
  })
}

export function pauseTimelapse(paused: boolean): Promise<void> {
  return inTurn(async () => {
    if (job && page) await command({ do: 'pause', paused })
  })
}

async function finish(): Promise<TimelapseResult> {
  const j = job
  if (!j) return { pictures: 0 }
  const r = page ? await command({ do: 'end' }) : { pictures: 0, error: 'The recorder stopped working.' }
  job = null
  const wrote = !!j.handle
  await j.handle?.close().catch(() => {})
  if (!wrote) {
    // Not a single picture: leave nothing behind.
    await rm(j.video, { force: true })
    await rm(picturesFile(j.video), { force: true })
    await rmdir(dirname(j.video)).catch(() => {})
    return { ...r, pictures: 0 }
  }
  return { ...r, pictures: Math.max(1, r.pictures) }
}

/** End the recording and finish its file. `pictures: 0` means there is no file. */
export function endTimelapse(): Promise<TimelapseResult> {
  return inTurn(finish)
}

/** The session is over: end what still records, then close the hidden page. */
export function closeTimelapse(): Promise<void> {
  return inTurn(async () => {
    await finish()
    const w = page
    page = null
    ready = null
    if (w && !w.isDestroyed()) w.destroy()
  })
}

/** Close the hidden page now, whatever it is doing (it must never keep the app open). */
export function dropRecorder(): void {
  if (page && !page.isDestroyed()) page.destroy()
}

/** What was written down about a video; null when either file is gone or empty. */
export async function readRecording(video: string): Promise<{ head: TimelapseHead; pictures: TimelapsePicture[] } | null> {
  // Opened right after the session: let the recorder finish the file first.
  await queue
  try {
    if (!(await stat(video)).size) return null
    return readTimelapse(await readFile(picturesFile(video), 'utf8'))
  } catch {
    return null
  }
}

export const timelapseRunning = (): boolean => !!job || !!page
