import { useMemo, useState } from 'react'
import { thumbUrl } from '@shared/api'
import type { Folder } from '@shared/types'
import {
  assetMap,
  childFolders,
  countLabel,
  folderCounts,
  folderCover,
  folderLabel,
  folderPath,
  imagesBelow,
  imagesIn,
  knownPicks,
  poolSize,
  sortItems,
  toggleFolder,
  toggleImage,
  type Picks
} from '../lib/library'
import { useApp } from '../store'
import { Check, Close, Folder as FolderIcon, Images } from './Icons'
import { FolderArt, FolderTrail, TileCheck } from './LibraryTiles'
import { Button } from './ui'

/** The folder the picker showed last, so coming back to Practice opens it again. */
let lastFolder: string | undefined

/**
 * Choose what to practice. Browsing and picking are separate, so looking
 * around never changes what you picked:
 * - click a folder to open it (the path above goes back up); an empty one
 *   doesn't open, it says so
 * - the check in its corner picks it: every image inside, sub-folders included
 * - "Pick this folder" picks the folder you are in
 * - its images show too: click them to pick only some
 * An image reached through two picked folders is drawn once.
 */
export function FolderPicker({ value, onChange }: { value: { boardIds?: string[]; folderIds?: string[]; imageIds?: string[] }; onChange: (picks: Picks) => void }) {
  const library = useApp((s) => s.library)
  const { folders, images } = library
  const go = useApp((s) => s.go)
  const notify = useApp((s) => s.notify)
  const missing = useApp((s) => s.missing)
  const [query, setQuery] = useState('')
  const [here, setHere] = useState<string | undefined>(() => (lastFolder && folders.some((f) => f.id === lastFolder) ? lastFolder : undefined))
  const open = (id?: string) => {
    lastFolder = id
    setHere(id)
    setQuery('')
  }
  const assets = useMemo(() => assetMap(library.assets), [library.assets])
  const lib = { folders, images }
  const picks = useMemo(() => knownPicks({ folders, images }, value), [folders, images, value])
  const picked = picks.folderIds
  const total = useMemo(() => poolSize({ folders, images }, assets, picks.folderIds, picks.imageIds), [folders, images, assets, picks])
  /** Opening an empty folder would show nothing to pick, so it says so instead. */
  const openFolder = (f: Folder) => {
    if (imagesBelow(lib, f.id).length) return open(f.id)
    notify(`“${f.name}” is empty.`, { label: 'Add images in Library', run: () => go({ name: 'library', folderId: f.id }) })
  }

  if (!folders.length) {
    return (
      <div className="rounded-md border border-dashed border-line px-4 py-5 text-muted">
        No references yet.{' '}
        <Button tone="ghost" className="h-7 px-2 text-blue" onClick={() => go({ name: 'library' })}>
          Add a folder or a Pinterest board
        </Button>
      </div>
    )
  }

  /** The picked folder above this one, if any (then this one is in already). */
  const pickedAbove = (f: Folder) => folderPath(folders, f.parentId).find((p) => picked.includes(p.id))
  const toggle = (f: Folder) => {
    if (!pickedAbove(f)) onChange(toggleFolder(lib, picks, f.id))
  }

  const searching = query.trim() !== ''
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown: Folder[] = searching
    ? folders.filter((f) => words.every((w) => `${f.name} ${(f.tags ?? []).join(' ')}`.toLowerCase().includes(w)))
    : childFolders(folders, here)
  const current = folders.find((f) => f.id === here)
  const hereImages = searching ? [] : sortItems(imagesIn(images, here), 'name', () => 0, () => 0)
  const hereIn = !!current && (picked.includes(current.id) || !!pickedAbove(current))
  const single = new Set(picks.imageIds)
  const gone = new Set(missing)
  const hereOn = hereIn ? hereImages.length : hereImages.filter((i) => single.has(i.assetId)).length

  return (
    <div className="grid gap-3">
      {(picked.length > 0 || single.size > 0) && (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Picked">
          {picked.map((id) => {
            const f = folders.find((x) => x.id === id)!
            const n = imagesBelow(lib, id).length
            return (
              <span key={id} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-blue-soft pl-2.5 pr-1 text-[13px] text-blue">
                <FolderIcon size={13} /> {f.name}
                <span className="tnum text-blue/70">· {n} {n === 1 ? 'image' : 'images'}</span>
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => toggle(f)} className="flex h-5 w-5 items-center justify-center rounded-full hover:bg-blue/20">
                  <Close size={11} />
                </button>
              </span>
            )
          })}
          {single.size > 0 && (
            <span className="tnum inline-flex h-7 items-center gap-1.5 rounded-full bg-blue-soft pl-2.5 pr-1 text-[13px] text-blue">
              <Images size={13} /> {single.size} single {single.size === 1 ? 'image' : 'images'}
              <button
                type="button"
                aria-label="Remove the single images"
                onClick={() => onChange({ ...picks, imageIds: [] })}
                className="flex h-5 w-5 items-center justify-center rounded-full hover:bg-blue/20"
              >
                <Close size={11} />
              </button>
            </span>
          )}
          <span className="tnum px-1 text-[12.5px] text-muted">{total === 1 ? '1 image' : `${total} different images`} in all</span>
          <button type="button" onClick={() => onChange({ folderIds: [], imageIds: [] })} className="px-1 text-[12.5px] text-muted hover:text-ink">
            Clear
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          aria-label="Search folders"
          value={query}
          placeholder="Search folders"
          onChange={(e) => setQuery(e.target.value)}
          className="h-8 w-56 rounded-full bg-surface px-3.5 text-[13px] text-ink outline-none ring-1 ring-line placeholder:text-muted/70 focus:ring-blue"
        />
        {!searching && <FolderTrail folderId={here} onOpen={open} />}
        {!searching && current && (
          <button
            type="button"
            aria-pressed={picked.includes(current.id) || !!pickedAbove(current)}
            onClick={() => toggle(current)}
            disabled={!!pickedAbove(current)}
            className={`ml-auto inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] ring-1 transition-colors disabled:opacity-60 ${
              picked.includes(current.id) || pickedAbove(current) ? 'bg-blue-soft text-blue ring-blue' : 'text-ink ring-line hover:ring-muted'
            }`}
          >
            {(picked.includes(current.id) || pickedAbove(current)) && <Check size={13} strokeWidth={2.6} />}
            {picked.includes(current.id) ? 'Picked' : pickedAbove(current) ? `In “${pickedAbove(current)!.name}”` : 'Pick this folder'}
          </button>
        )}
      </div>
      {shown.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(clamp(150px,10vw,200px),1fr))] gap-2.5">
          {shown.map((f) => {
            const above = pickedAbove(f)
            const on = picked.includes(f.id) || !!above
            return (
              <div key={f.id} className="group relative" title={above ? `In the picked folder “${above.name}”` : undefined}>
                <button
                  type="button"
                  aria-label={`${f.name}, folder, ${countLabel(folderCounts(lib, f.id))}`}
                  onClick={() => openFolder(f)}
                  className={`block w-full rounded-md p-1.5 text-left ring-1 transition-colors ${on ? 'bg-blue-soft ring-blue' : 'bg-surface ring-line hover:ring-muted'}`}
                >
                  <FolderArt images={folderCover(lib, assets, f.id)} small label={countLabel(folderCounts(lib, f.id))} />
                  <span className="mt-1.5 block truncate px-1 text-[13px] text-ink">{f.name}</span>
                  {searching && <span className="block truncate px-1 text-[12px] text-muted">In {folderLabel(folders, f.parentId) || 'Library'}</span>}
                </button>
                <TileCheck checked={on} show={on || picked.length > 0} onToggle={() => toggle(f)} label={`Pick ${f.name} to practice`} />
              </div>
            )
          })}
        </div>
      )}
      {hereImages.length > 0 && (
        <div className="grid gap-2">
          <div className="tnum text-[12.5px] text-muted" aria-live="polite">
            {hereOn} of {hereImages.length} {hereImages.length === 1 ? 'image' : 'images'} here picked. Click images to choose which ones.
          </div>
          <div
            role="group"
            aria-label="Images in this folder"
            className="grid max-h-[420px] grid-cols-[repeat(auto-fill,minmax(clamp(84px,6vw,120px),1fr))] gap-2 overflow-y-auto p-0.5"
          >
            {hereImages.map((i) => {
              const on = hereIn || single.has(i.assetId)
              const path = assets.get(i.assetId)?.path
              return (
                <button
                  key={i.id}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  aria-label={`${i.name}, image`}
                  title={i.name}
                  onClick={() => onChange(toggleImage(lib, picks, i))}
                  className={`relative aspect-[3/4] overflow-hidden rounded-md bg-surface ring-1 transition-shadow ${on ? 'ring-2 ring-blue' : 'opacity-70 ring-line hover:opacity-100 hover:ring-muted'}`}
                >
                  {path && !gone.has(i.assetId) ? (
                    <img src={thumbUrl(path, 240)} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full items-center justify-center text-[12px] text-red">Missing</span>
                  )}
                  {on && (
                    <span className="absolute left-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded bg-blue text-bg">
                      <Check size={12} strokeWidth={2.6} />
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      )}
      {!shown.length && !hereImages.length && <p className="text-muted">{searching ? `No folder matches “${query}”.` : 'This folder is empty.'}</p>}
      {!searching && <p className="text-[12.5px] text-muted">Click a folder to open it. The check in its corner picks it, with everything inside, also what you add later.</p>}
    </div>
  )
}
