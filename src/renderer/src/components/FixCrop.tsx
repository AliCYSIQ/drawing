// "Follow the canvas" keeps the picture of the whole window next to each
// capture. When it was cut wrong, this cuts it again: the same picture, only
// more or less of it, so nothing has to be drawn or captured twice.

import { useEffect, useState } from 'react'
import { imageUrl } from '@shared/api'
import type { Crop, WholePicture } from '@shared/capture'
import { filesInUse, replaceCapture } from '../lib/review'
import { useApp } from '../store'
import { CropArea } from './Capture'
import { Button } from './ui'

/** Shows only for captures that have their whole window. */
export function FixCropButton({ sessionId, path, className }: { sessionId: string; path: string; className?: string }) {
  const [whole, setWhole] = useState<WholePicture | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let here = true
    setWhole(null)
    void window.api.wholePicture(path).then((w) => here && setWhole(w))
    return () => {
      here = false
    }
  }, [path])
  if (!whole) return null
  return (
    <>
      <Button tone="ghost" className={className} onClick={() => setOpen(true)} title="Cut this capture again from the picture of the whole window">
        Fix the crop
      </Button>
      {open && <FixCropDialog sessionId={sessionId} path={path} whole={whole} onClose={() => setOpen(false)} />}
    </>
  )
}

function FixCropDialog({ sessionId, path, whole, onClose }: { sessionId: string; path: string; whole: WholePicture; onClose: () => void }) {
  const updateSession = useApp((s) => s.updateSession)
  const notify = useApp((s) => s.notify)
  const [crop, setCrop] = useState<Crop | null>(whole.crop)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    // Review has its own keys (arrows, tags); they rest while this is open.
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation()
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const save = async () => {
    if (!crop) return
    setBusy(true)
    const next = await window.api.cutAgain(path, crop).catch(() => null)
    onClose()
    if (!next) return notify('The capture could not be cut again. It is unchanged.')
    updateSession(sessionId, (s) => replaceCapture(s, path, next, whole.crop, crop))
    notify('The capture is cut again.', { label: 'Undo', run: () => updateSession(sessionId, (s) => replaceCapture(s, next, path, crop, whole.crop)) })
    // Once Undo is gone, only the cut that is used stays.
    setTimeout(() => {
      const session = useApp.getState().sessions.find((x) => x.id === sessionId)
      const used = session ? filesInUse(session) : new Set<string>()
      // Undone: the new cut goes. Kept: the old one (a cut made after this one looks after its own files).
      const gone = used.has(path) ? next : path
      if (!used.has(gone)) void window.api.deleteSessionFile(gone)
    }, 10_000)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-6" role="dialog" aria-label="Fix the crop">
      <div className="flex max-h-full w-[min(1000px,100%)] flex-col overflow-hidden rounded-lg bg-surface shadow-[0_12px_40px_rgba(0,0,0,0.4)] ring-1 ring-line">
        <div className="overflow-y-auto p-6">
          <h2 className="text-[17px] font-semibold">Fix the crop</h2>
          <p className="mt-1 text-muted">This is the whole window as it was. Drag over the part you want to keep. Your red marks stay on the same lines.</p>
          <CropArea src={imageUrl(whole.path)} enabled crop={crop} onCrop={setCrop} />
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-6 py-4">
          <Button tone="ghost" className="mr-auto" onClick={() => setCrop({ x: 0, y: 0, width: 1, height: 1 })}>
            Whole window
          </Button>
          <Button tone="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button tone="primary" disabled={!crop || busy} onClick={() => void save()}>
            Use this part
          </Button>
        </div>
      </div>
    </div>
  )
}
