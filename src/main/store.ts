import { app } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { marksFileName } from '@shared/marks'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { StoreName } from '@shared/types'

const NAMES: StoreName[] = ['boards', 'library', 'sessions', 'challenges', 'presets', 'skills', 'settings']

/** Everything the app saves lives here (inside Electron's userData folder). */
export function dataDir(...parts: string[]): string {
  return join(app.getPath('userData'), 'data', ...parts)
}

function file(name: StoreName): string {
  if (!NAMES.includes(name)) throw new Error(`Unknown store: ${name}`)
  return dataDir(`${name}.json`)
}

export async function load<T>(name: StoreName): Promise<T | null> {
  let text: string
  try {
    text = await readFile(file(name), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  try {
    return JSON.parse(text) as T
  } catch {
    // Keep the damaged file for recovery instead of silently overwriting it.
    await rename(file(name), `${file(name)}.corrupt-${Date.now()}`)
    return null
  }
}

// One write at a time per file, so a slow write can't land after a newer one.
const queues = new Map<StoreName, Promise<void>>()

export function save(name: StoreName, data: unknown): Promise<void> {
  const prev = queues.get(name) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(() => writeAtomic(file(name), JSON.stringify(data)))
  queues.set(name, next)
  return next
}

/**
 * Review marks: one file per session in data/marks (see src/shared/marks.ts).
 * All of them are read at startup, by session id; a damaged one is set aside
 * like a damaged store file.
 */
export async function loadAllMarks(): Promise<Record<string, unknown>> {
  const dir = dataDir('marks')
  if (!existsSync(dir)) return {}
  const out: Record<string, unknown> = {}
  const names = (await readdir(dir)).filter((n) => n.endsWith('.json'))
  await Promise.all(
    names.map(async (n) => {
      const path = join(dir, n)
      try {
        out[n.slice(0, -5)] = JSON.parse(await readFile(path, 'utf8'))
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return
        await rename(path, `${path}.corrupt-${Date.now()}`).catch(() => {})
      }
    })
  )
  return out
}

const marksQueues = new Map<string, Promise<void>>()

/** Save one session's marks; null removes its file (no marks left). One write at a time per file. */
export function saveMarks(sessionId: string, data: unknown): Promise<void> {
  const name = marksFileName(String(sessionId))
  if (name === '.json') return Promise.resolve()
  const path = dataDir('marks', name)
  const prev = marksQueues.get(name) ?? Promise.resolve()
  const next = prev
    .catch(() => {})
    .then(async () => {
      if (data === null) return rm(path, { force: true })
      await mkdir(dataDir('marks'), { recursive: true })
      return writeAtomic(path, JSON.stringify(data))
    })
  marksQueues.set(name, next)
  return next
}

async function writeAtomic(target: string, text: string): Promise<void> {
  await mkdir(dataDir(), { recursive: true })
  const tmp = `${target}.tmp`
  await writeFile(tmp, text, 'utf8')
  // Windows can briefly lock the target (antivirus, indexer); retry a few times.
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(tmp, target)
      return
    } catch (err) {
      if (attempt >= 5) throw err
      await new Promise((r) => setTimeout(r, 50 * (attempt + 1)))
    }
  }
}

/**
 * Windows' own tar (bsdtar, which writes and reads zip files). Not just
 * "tar.exe" from PATH: a GNU tar that comes first (Git for Windows, MSYS2)
 * can't make zips and reads "C:\\…" as a network host.
 */
export function windowsTar(): string {
  const own = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
  return existsSync(own) ? own : 'tar.exe'
}

/** Zip the data folder (without the thumbnail cache, and without older backups, so zips don't grow inside each other) using Windows' built-in tar. */
export async function exportZip(target: string, timelapses = true): Promise<void> {
  await mkdir(dataDir(), { recursive: true })
  await promisify(execFile)(windowsTar(), ['-a', '-c', '-f', target, '--exclude', 'thumbs', '--exclude', 'backups', ...(timelapses ? [] : ['--exclude', 'timelapse-*']), '-C', dataDir(), '.'])
}
