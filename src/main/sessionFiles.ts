// Files the app keeps for sessions (canvas captures, review photos, kept
// copies of references) that nothing uses any more: sessions deleted from
// History, a capture removed in Review while the app was closing, "Test
// capture" pictures. They are removed at startup, once Undo is long gone.
//
// Rules, so nothing that is still needed can go:
// - only files inside the app's own captures, photos and kept folders;
// - only when the sessions file was read without problems (the page sends
//   what it loaded; a missing or damaged file sends nothing);
// - a file any session still names is kept, whatever folder it is in;
// - a folder named after a session that still exists, or after the free
//   drawing session that is still going, is kept whole.

import { existsSync } from 'node:fs'
import { readdir, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { log } from './log'
import { dataDir } from './store'
import { unusedSessionFiles, type Listing, type SessionFileUse } from '@shared/sessionFiles'

export type { SessionFileUse }


async function list(): Promise<Listing[]> {
  const out: Listing[] = []
  for (const root of ['captures', 'photos'] as const) {
    const dir = dataDir(root)
    if (!existsSync(dir)) continue
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue
      for (const f of await readdir(join(dir, e.name), { withFileTypes: true }).catch(() => [])) {
        if (f.isFile()) out.push({ root, folder: e.name, path: join(dir, e.name, f.name) })
      }
    }
  }
  // Marks files (data/marks/<session id>.json) of sessions that are gone. Damaged ones (.corrupt-…) stay for recovery.
  const marks = dataDir('marks')
  if (existsSync(marks)) {
    for (const f of await readdir(marks, { withFileTypes: true })) {
      if (f.isFile() && f.name.endsWith('.json')) out.push({ root: 'marks', folder: f.name.slice(0, -5), path: join(marks, f.name) })
    }
  }
  const kept = dataDir('kept')
  if (existsSync(kept)) {
    for (const f of await readdir(kept, { withFileTypes: true })) if (f.isFile()) out.push({ root: 'kept', path: join(kept, f.name) })
  }
  return out
}

/** Remove session files nothing uses, then empty session folders. Returns how many files went. */
export async function cleanSessionFiles(use: SessionFileUse): Promise<number> {
  if (!Array.isArray(use?.ids) || !Array.isArray(use?.paths)) return 0
  const unused = unusedSessionFiles(await list(), use)
  for (const path of unused) await rm(path, { force: true })
  for (const root of ['captures', 'photos']) {
    const dir = dataDir(root)
    if (!existsSync(dir)) continue
    for (const e of await readdir(dir, { withFileTypes: true })) {
      // rmdir only removes a folder that is empty.
      if (e.isDirectory()) await rmdir(join(dir, e.name)).catch(() => {})
    }
  }
  if (unused.length) log('info', `Removed ${unused.length} session files nothing uses any more`)
  return unused.length
}
