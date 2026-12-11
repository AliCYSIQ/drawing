// Files linked to a session, e.g. the Clip Studio file you drew in, so you
// can get back to it later. Optional, and only links: the app never moves,
// changes or deletes a linked file.

import { useEffect, useState } from 'react'
import type { LinkedFile } from '@shared/types'
import { useApp } from '../store'
import { Close, Folder, Link } from './Icons'
import { Button } from './ui'

export const fileName = (p: string) => p.split(/[\\/]/).pop() || p
const folderOf = (p: string) => p.slice(0, Math.max(0, p.length - fileName(p).length - 1))

/** The linked files of a session: open, show in folder, find again, remove; add by button or by dropping a file. */
export function LinkedFiles({ links, update }: { links: LinkedFile[]; update: (fn: (links: LinkedFile[]) => LinkedFile[]) => void }) {
  const notify = useApp((s) => s.notify)
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [over, setOver] = useState(false)
  const key = links.map((l) => l.path).join('|')

  useEffect(() => {
    let live = true
    if (!links.length) return setGone(new Set())
    void window.api.missingFiles(links.map((l) => l.path)).then((m) => live && setGone(new Set(m)))
    return () => {
      live = false
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  const add = (path: string) => {
    if (!path) return
    if (links.some((l) => l.path.toLowerCase() === path.toLowerCase())) return notify('That file is linked already.')
    update((list) => [...list, { path, addedAt: Date.now() }])
  }
  const pick = async () => {
    const path = await window.api.pickLinkedFile(links[0]?.path)
    if (path) add(path)
  }
  const relink = async (old: LinkedFile) => {
    const path = await window.api.pickLinkedFile(old.path)
    if (path) update((list) => list.map((l) => (l.path === old.path ? { ...l, path } : l)))
  }
  const remove = (link: LinkedFile) => {
    const at = links.indexOf(link)
    update((list) => list.filter((l) => l.path !== link.path))
    notify(`Unlinked ${fileName(link.path)}. The file itself is untouched.`, {
      label: 'Undo',
      run: () =>
        update((list) => {
          if (list.some((l) => l.path === link.path)) return list
          const next = list.slice()
          next.splice(Math.min(at, next.length), 0, link)
          return next
        })
    })
  }
  const open = async (link: LinkedFile) => {
    const err = await window.api.openLinkedFile(link.path)
    if (err) notify(err)
  }

  return (
    <section
      aria-label="Linked files"
      className={`min-w-0 rounded-md ${over ? 'outline-2 outline-dashed outline-blue' : ''}`}
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (![...e.dataTransfer.types].includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        setOver(false)
        for (const f of e.dataTransfer.files) add(window.api.pathForFile(f))
      }}
    >
      <div className="flex items-center justify-between pb-2">
        <span className="text-muted">Linked files</span>
        <button type="button" onClick={() => void pick()} className="text-[12.5px] text-blue hover:underline">
          Link a file…
        </button>
      </div>
      {!links.length ? (
        <p className="text-[12.5px] text-muted/80">Optional. Link the file you drew in (a Clip Studio file, say) to open it from here later. You can also drop it here.</p>
      ) : (
        <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5">
          {links.map((l) => {
            const missing = gone.has(l.path)
            return (
              <li key={l.path} className="group min-w-0 rounded-md bg-surface px-2.5 py-2 ring-1 ring-line">
                <div className="flex items-start gap-2">
                  <Link size={14} className="mt-0.5 shrink-0 text-muted" />
                  <div className="min-w-0 flex-1">
                    <div className={`truncate ${missing ? 'text-muted line-through' : 'text-ink'}`} title={l.path}>
                      {fileName(l.path)}
                    </div>
                    <div className="truncate text-[11.5px] text-muted" title={l.path}>
                      {missing ? 'Not found. It was moved, renamed or deleted.' : folderOf(l.path)}
                    </div>
                  </div>
                  <button type="button" aria-label={`Unlink ${fileName(l.path)}`} title="Unlink (the file is untouched)" onClick={() => remove(l)} className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted hover:bg-line hover:text-red">
                    <Close size={12} />
                  </button>
                </div>
                <div className="mt-1.5 flex gap-1.5 pl-[22px]">
                  {missing ? (
                    <Button tone="ghost" className="!h-7 !px-2 text-[12.5px]" onClick={() => void relink(l)}>
                      Find…
                    </Button>
                  ) : (
                    <>
                      <Button className="!h-7 !px-2 text-[12.5px]" onClick={() => void open(l)}>
                        Open
                      </Button>
                      <Button tone="ghost" className="!h-7 !px-2 text-[12.5px]" onClick={() => void window.api.revealLinkedFile(l.path)}>
                        <Folder size={13} /> Show in folder
                      </Button>
                    </>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
