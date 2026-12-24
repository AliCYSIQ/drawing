import type {
  FloatState,
  FolderInfo,
  FoundFile,
  HotkeyAction,
  Hotkeys,
  PinterestImport,
  PinterestProgress,
  Region,
  ScannedDir,
  StoreName,
  UpdateStatus
} from './types'
import type { BackupInfo, ResetPart } from './reset'
import type { TimelapseHead, TimelapseOptions, TimelapsePicture, TimelapseResult } from './timelapse'
import type { CaptureResult, CaptureTarget, Crop, FoundCanvas, WholePicture, WindowChoice } from './capture'

/** What the preload script exposes as `window.api`. */
export interface Api {
  load<T>(name: StoreName): Promise<T | null>
  save(name: StoreName, data: unknown): Promise<void>

  pickFolder(): Promise<string | null>
  pickImages(): Promise<string[]>
  /** A disk folder and its sub-folders with images, each with its own image files. */
  scanTree(dir: string): Promise<ScannedDir[]>
  inspectFolder(dir: string): Promise<FolderInfo>
  /** SHA-256 of each file (null where it can't be read). */
  hashFiles(paths: string[]): Promise<(string | null)[]>
  /** Which of these files no longer exist. */
  missingFiles(paths: string[]): Promise<string[]>
  /** Every session's review marks file, by session id (see shared/marks.ts). */
  loadMarks(): Promise<Record<string, unknown>>
  /** Save one session's marks; null removes them. */
  saveMarks(sessionId: string, data: unknown): Promise<void>
  /** Choose a file to link to a session (starting near `current`); null when cancelled. */
  pickLinkedFile(current?: string): Promise<string | null>
  /** Open a linked file in its own app; returns a message when it can't. */
  openLinkedFile(path: string): Promise<string | null>
  /** Show a linked file in Explorer. */
  revealLinkedFile(path: string): Promise<void>
  /** New paths for images after their folder moved (null where not found). */
  relinkFolder(oldDir: string, newDir: string, paths: string[]): Promise<(string | null)[]>
  /** Keep a smaller copy of a practiced reference for history; returns its path. */
  keepReference(imageId: string, path: string): Promise<string | null>
  /** Copy files into the app's own folder (the originals are only read); null where one can't be read. */
  copyFiles(folderId: string, paths: string[], baseDir?: string): Promise<(FoundFile | null)[]>
  /** Size and new-asset id of picked image files. */
  filesInfo(paths: string[]): Promise<FoundFile[]>
  /** Download an image URL into the app's folder. */
  importUrl(folderId: string, url: string): Promise<FoundFile & { sourceUrl?: string }>
  /** Save pasted or dropped image bytes into the app's folder. */
  importBytes(folderId: string, name: string, bytes: Uint8Array): Promise<FoundFile>
  /** `known`: pins already saved (pin id → file), never downloaded again. Deletes nothing. */
  importPinterest(folderId: string, url: string, known?: Record<string, string>): Promise<PinterestImport>
  onPinterestProgress(cb: (p: PinterestProgress) => void): () => void
  /** Delete what a failed first Pinterest import downloaded for a folder that was never saved. */
  removeImportFiles(folderId: string): Promise<void>
  /** Remove stored images nothing needs any more (only in the app's own folders); returns how many. */
  cleanStoredFiles(inUse: string[]): Promise<number>
  /** Remove captures, photos and kept copies no session uses any more (only in the app's own folders); returns how many. */
  cleanSessionFiles(use: { ids: string[]; paths: string[]; imageIds?: string[] }): Promise<number>
  /** Path of a dropped File, or '' when it isn't on disk. */
  pathForFile(file: File): string
  pickPhotos(): Promise<string[]>
  /** Copy a page photo into the data folder; returns the stored path. */
  keepPhoto(sessionId: string, path: string): Promise<string>
  /** Delete a capture or review photo the app keeps (only files in its own folders). */
  deleteSessionFile(path: string): Promise<boolean>

  setFloat(state: FloatState): Promise<void>
  onFloatChanged(cb: (state: FloatState) => void): () => void
  setHotkeys(hotkeys: Hotkeys): Promise<Record<HotkeyAction, boolean>>
  /** Also keeps the screen awake while a session runs. */
  setSessionActive(active: boolean): Promise<void>
  /** Interface size, 0.8–1.5. */
  setZoom(factor: number): Promise<void>
  onHotkey(cb: (action: 'pause' | 'next') => void): () => void

  pickRegion(): Promise<Region | null>
  /** Capture the chosen window (or the older screen area); never falls back to the whole screen. */
  capture(target: CaptureTarget, sessionId: string, index: number): Promise<CaptureResult>
  /** Open windows to choose from (the app's own are left out; minimized ones aren't listed). */
  listWindows(): Promise<WindowChoice[]>
  /** A big picture of one window, for choosing the part to capture; null if it isn't open. */
  windowPreview(id: string): Promise<string | null>
  /** Follow the canvas: get ready before the first capture, so it doesn't wait. */
  prepareCapture(target: CaptureTarget): Promise<void>
  /** Follow the canvas: where it would cut this window now; null if the window isn't open. */
  findCanvas(id: string): Promise<FoundCanvas | null>
  /** The whole window a capture was cut from (kept by "Follow the canvas"); null for other captures. */
  wholePicture(path: string): Promise<WholePicture | null>
  /** Cut a capture again from its whole window; returns the new file (the old one stays until it is deleted). */
  cutAgain(path: string, crop: Crop): Promise<string | null>
  setCaptureProtection(on: boolean): Promise<void>

  /** Record the chosen window into the session's folder, until endTimelapse. Answers with the video's path at once. */
  beginTimelapse(target: CaptureTarget, sessionId: string, options: TimelapseOptions): Promise<{ path?: string; error?: string }>
  pauseTimelapse(paused: boolean): Promise<void>
  /** `pictures: 0`: nothing was recorded, and there is no file. */
  endTimelapse(): Promise<TimelapseResult>
  /** The session is over: the recorder closes. */
  closeTimelapse(): Promise<void>
  /** Why a recording has no pictures right now (the window is closed, …). */
  onTimelapseProblem(cb: (message: string) => void): () => void
  /** What was written down about a recorded video; null when it isn't there any more. */
  readTimelapse(video: string): Promise<{ head: TimelapseHead; pictures: TimelapsePicture[] } | null>

  minimize(): void
  toggleMaximize(): void
  close(): void
  /** Move the window (float mode drags it by hand so hover still works). */
  moveWindow(x: number, y: number): void
  onMaximized(cb: (maximized: boolean) => void): () => void
  /** Sends the picked rectangle from the region-picker window. */
  regionDone(rect: { x: number; y: number; width: number; height: number } | null): void

  openDataFolder(): Promise<void>
  /** `timelapses` false leaves the videos out: they are most of the size. */
  /** Make a video to share: begin it (answers with its path), write it, end it (`keep` false: it is thrown away). */
  startVideo(name: string): Promise<string>
  writeVideo(data: Uint8Array, position: number): Promise<void>
  endVideo(keep: boolean): Promise<void>
  /** Put a made video on the clipboard, as a file. */
  copyVideo(path: string): Promise<void>
  /** Ask where to save a made video; answers with where, or null when cancelled. */
  saveVideoAs(path: string): Promise<string | null>

  exportBackup(timelapses?: boolean): Promise<string | null>
  /** Start over: what the parts hold moves into a backup, then the page reloads. */
  resetData(parts: ResetPart[]): Promise<{ backup: string }>
  listBackups(): Promise<BackupInfo[]>
  /** Put a backup back (what it replaces is kept in a new backup); the page reloads. */
  restoreBackup(name: string): Promise<{ error?: string }>
  /** Pick a backup .zip and restore it. */
  restoreZip(): Promise<{ error?: string; cancelled?: boolean }>
  openBackups(): Promise<void>

  /** Version numbers and where the data lives. */
  appInfo(): Promise<AppInfo>
  /** CPU and memory of each part of the app (main, page, GPU…). */
  metrics(): Promise<ProcessMetric[]>
  /** The last lines of the app log (crashes, hangs, slow work). */
  recentLog(): Promise<string[]>
  openLog(): Promise<void>
  /** Write a page error to the app log. */
  log(level: 'warn' | 'error', message: string): void

  /** Check GitHub Releases for a newer version; it downloads in the background. */
  checkUpdates(): Promise<UpdateStatus>
  updateStatus(): Promise<UpdateStatus>
  onUpdateStatus(cb: (s: UpdateStatus) => void): () => void
  /** Restart into the downloaded version (call after saving). */
  installUpdate(): Promise<void>
  /** The app is closing: save what is waiting, then call flushed(). */
  onFlush(cb: () => void): () => void
  flushed(): void
}

export interface AppInfo {
  version: string
  electron: string
  chrome: string
  dataDir: string
  /** GitHub releases page of the installed app; null when running from source. */
  releasesUrl: string | null
}

export interface ProcessMetric {
  /** Browser = main process, Tab = the app's page, GPU… */
  type: string
  name: string
  /** Percent of one CPU core since the last call. */
  cpu: number
  memoryMB: number
}

/** URL the renderer uses to show a local image. */
/** `fallback` (a kept copy) is shown if the file at `path` is gone. */
export function imageUrl(path: string, fallback?: string): string {
  const extra = fallback ? `&fallback=${encodeURIComponent(fallback)}` : ''
  return `ref://image/?path=${encodeURIComponent(path)}${extra}`
}

/** A timelapse video of a session, to fetch whole. */
export function videoUrl(path: string): string {
  return `ref://video/?path=${encodeURIComponent(path)}`
}

export function thumbUrl(path: string, size = 320, fallback?: string): string {
  const extra = fallback ? `&fallback=${encodeURIComponent(fallback)}` : ''
  return `ref://thumb/?path=${encodeURIComponent(path)}&size=${size}${extra}`
}
