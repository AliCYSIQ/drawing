// Which session files nothing uses any more (see src/main/sessionFiles.ts).
// Pure, so the rules can be tested.

export interface SessionFileUse {
  /** Ids of every saved session, and of a free drawing session still going. */
  ids: string[]
  /** Every file a session names (captures, photos, page photos, drawings, kept copies). */
  paths: string[]
  /**
   * Every reference a session drew (asset ids). A kept copy is named after its
   * reference, so it stays even when the session never recorded its path
   * (the app closed right after the session).
   */
  imageIds?: string[]
}

export interface Listing {
  /** captures/<folder>/<file>, photos/<folder>/<file>, kept/<file>. */
  root: 'captures' | 'photos' | 'kept' | 'marks'
  /** Folder name inside captures or photos; for marks, the session id the file is named after; none for kept. */
  folder?: string
  path: string
}

/**
 * A file's place inside the data folder ("kept/x.jpg", "captures/id/001.png"),
 * so a session that names it under an older data folder path (a backup
 * restored on another PC, a moved user folder) still counts as using it.
 */
function tail(path: string): string {
  const parts = path.toLowerCase().split(/[\\/]+/)
  for (let i = parts.length - 2; i >= 0; i--) {
    if (parts[i] === 'kept') return parts.slice(i).join('/')
    if ((parts[i] === 'captures' || parts[i] === 'photos') && i <= parts.length - 3) return parts.slice(i).join('/')
  }
  return parts.join('/')
}

/** Which listed files can go. Pure, so the rules above can be tested. */
export function unusedSessionFiles(files: Listing[], use: SessionFileUse): string[] {
  const ids = new Set(use.ids.map(safeName))
  const paths = new Set(use.paths.filter((p) => typeof p === 'string').map(tail))
  const images = new Set((use.imageIds ?? []).map((id) => `kept/${safeName(id).toLowerCase()}.jpg`))
  return files
    .filter((f) => {
      if (f.root === 'marks') return f.folder === undefined || !ids.has(f.folder)
      if (paths.has(tail(f.path))) return false
      if (f.root === 'kept' && images.has(tail(f.path))) return false
      if (f.root !== 'kept' && f.folder !== undefined && ids.has(f.folder)) return false
      return true
    })
    .map((f) => f.path)
}

/** The same name the app gives a session's folder (see capture.ts and keepPhoto). */
function safeName(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '')
}
