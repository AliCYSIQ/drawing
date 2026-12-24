// With "Follow the canvas", the picture of the whole window is kept next to
// the capture that was cut from it, so a wrong cut can be fixed in Review:
//   captures/<session>/001.png          the capture
//   captures/<session>/001-c1.png       the same, cut again in Review
//   captures/<session>/001.window.png   the whole window
//   captures/<session>/001.window.json  where each of them was cut
// They live in the session's folder, so they go when the session goes
// (sessionFiles.ts), and with the last capture cut from them.

import { nativeImage } from 'electron'
import { existsSync } from 'node:fs'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { cropRect, type Crop, type WholePicture } from '@shared/capture'
import { log } from './log'

const CUT = /^(\d+)(?:-c(\d+))?\.png$/

function names(capture: string): { dir: string; stem: string; whole: string; cuts: string } | null {
  const stem = CUT.exec(basename(capture))?.[1]
  if (!stem) return null
  const dir = dirname(capture)
  return { dir, stem, whole: join(dir, `${stem}.window.png`), cuts: join(dir, `${stem}.window.json`) }
}

async function readCuts(file: string): Promise<Record<string, Crop>> {
  try {
    const data: unknown = JSON.parse(await readFile(file, 'utf8'))
    return data && typeof data === 'object' ? (data as Record<string, Crop>) : {}
  } catch {
    return {}
  }
}

const valid = (c: Crop | undefined): c is Crop =>
  !!c && [c.x, c.y, c.width, c.height].every((n) => Number.isFinite(n) && n >= 0 && n <= 1) && c.width > 0 && c.height > 0

/** Keep the whole window next to a capture. The capture is safe already, so a failure here only costs the fixing. */
export async function keepWhole(capture: string, png: Buffer, crop: Crop): Promise<void> {
  const n = names(capture)
  if (!n) return
  try {
    await writeFile(n.whole, png)
    await writeFile(n.cuts, JSON.stringify({ [basename(capture)]: crop }))
  } catch (err) {
    log('warn', `The whole window's picture wasn't kept: ${(err as Error).message}`)
  }
}

/** The whole window a capture was cut from, and where; null for captures without one. */
export async function wholeOf(capture: string): Promise<WholePicture | null> {
  const n = names(capture)
  if (!n || !existsSync(n.whole)) return null
  const crop = (await readCuts(n.cuts))[basename(capture)]
  return valid(crop) ? { path: n.whole, crop } : null
}

/** Cut a capture again from its whole window. A new file, so the old one is still there for Undo. */
export async function cutAgain(capture: string, crop: Crop): Promise<string | null> {
  const n = names(capture)
  if (!n || !valid(crop) || !existsSync(n.whole)) return null
  const img = nativeImage.createFromPath(n.whole)
  if (img.isEmpty()) return null
  const { width, height } = img.getSize()
  const used = (await readdir(n.dir)).map((f) => CUT.exec(f)).filter((m) => m?.[1] === n.stem)
  const file = join(n.dir, `${n.stem}-c${Math.max(0, ...used.map((m) => Number(m![2] ?? 0))) + 1}.png`)
  await writeFile(file, img.crop(cropRect(crop, width, height)).toPNG())
  await writeFile(n.cuts, JSON.stringify({ ...(await readCuts(n.cuts)), [basename(file)]: crop }))
  return file
}

/** After a capture was deleted: its whole window goes too, unless another cut of it is still there. */
export async function dropWhole(capture: string): Promise<void> {
  const n = names(capture)
  if (!n) return
  const left = (await readdir(n.dir).catch(() => [] as string[])).some((f) => CUT.exec(f)?.[1] === n.stem)
  if (left) return
  await rm(n.whole, { force: true })
  await rm(n.cuts, { force: true })
}
