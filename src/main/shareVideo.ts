// Finished timelapse videos on their way out of the app: written to a folder
// of their own in Windows' temp folder, then copied to the clipboard (as a
// file, so it pastes into chats and folders) or saved where you choose.

import { app, dialog, type BrowserWindow } from 'electron'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, open, readdir, rm, stat, writeFile, type FileHandle } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { promisify } from 'node:util'

const root = () => join(app.getPath('temp'), 'Drawing Practice videos')
const KEEP_MS = 24 * 60 * 60_000

let writing: { path: string; handle: FileHandle } | null = null

function isOurs(path: unknown): path is string {
  if (typeof path !== 'string') return false
  const rel = relative(root(), path)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/** Begin a video; answers with its path. Its name is the one it is pasted under. */
export async function startVideo(name: string): Promise<string> {
  await endVideo(false)
  await mkdir(root(), { recursive: true })
  const dir = await mkdtemp(join(root(), 'v-'))
  const safe = String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Timelapse'
  const path = join(dir, `${safe}.mp4`)
  writing = { path, handle: await open(path, 'w') }
  return path
}

export async function writeVideo(data: Uint8Array, position: number): Promise<void> {
  if (!writing) throw new Error('No video is being written.')
  await writing.handle.write(data, 0, data.byteLength, position)
}

/** `keep` false: it was cancelled or failed, so it goes. */
export async function endVideo(keep: boolean): Promise<void> {
  const w = writing
  writing = null
  if (!w) return
  await w.handle.close()
  if (!keep) await rm(dirname(w.path), { recursive: true, force: true })
}

/** Put the file on the clipboard, as copying it in a folder would. Electron can't, Windows' own PowerShell can. */
export async function copyVideo(path: string): Promise<void> {
  if (!isOurs(path)) throw new Error('Not a video of this app.')
  await stat(path)
  // Tests must not touch the real clipboard.
  if (process.env.DRAWING_TEST_CLIPBOARD) return writeFile(process.env.DRAWING_TEST_CLIPBOARD, path)
  const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  // The path goes in through the environment, so nothing in a name can run.
  await promisify(execFile)(exe, ['-NoProfile', '-NonInteractive', '-STA', '-Command', "$ErrorActionPreference = 'Stop'; Set-Clipboard -LiteralPath $env:DRAWING_VIDEO"], {
    windowsHide: true,
    timeout: 15_000,
    env: { ...process.env, DRAWING_VIDEO: path }
  })
}

/** Ask where, and save a copy there. Null when cancelled. */
export async function saveVideoAs(window: BrowserWindow, path: string): Promise<string | null> {
  if (!isOurs(path)) throw new Error('Not a video of this app.')
  const r = await dialog.showSaveDialog(window, {
    title: 'Save the timelapse',
    defaultPath: join(app.getPath('videos'), basename(path)),
    filters: [{ name: 'Video', extensions: ['mp4'] }]
  })
  if (r.canceled || !r.filePath) return null
  await copyFile(path, r.filePath)
  return r.filePath
}

/** At start: videos made more than a day ago go (a copied one may still be waiting to be pasted). */
export async function tidyVideos(): Promise<void> {
  for (const name of await readdir(root()).catch(() => [] as string[])) {
    const dir = join(root(), name)
    const made = await stat(dir).catch(() => null)
    if (name.startsWith('v-') && made && Date.now() - made.mtimeMs > KEEP_MS) await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
