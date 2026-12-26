import { useEffect, useRef, useState, type ReactNode } from 'react'
import { imageUrl } from '@shared/api'
import { useApp } from '../store'
import { Close, Lock, Pin, Through } from './Icons'
import { usePanZoom, ZoomBadge } from './PanZoom'
import { GridOverlay, useReferenceKeys, useReferenceView } from './ReferenceTools'
import { referenceFilter } from '../lib/referenceTools'
import { IconButton } from './ui'

const HIDE_AFTER_MS = 4000
/** A press that moves less than this is a click, not a drag. */
const CLICK_SLOP = 4

/**
 * The area that shows a reference.
 *
 * Normal window: the controls appear on hover.
 * Float mode: hovering never shows anything, because it got in the way while
 * drawing next to the window. A click shows the controls; they hide again
 * after a few idle seconds, when the mouse leaves, or on the next click.
 * With click-through on they never show (the hotkeys still work).
 * Dragging the stage moves the window (by hand, so hover still works).
 *
 * The image zooms like every image in the app: scroll zooms, dragging moves
 * it (in float mode the right or middle button, since the left one moves the
 * window), double-click shows the whole image again. A new image starts
 * unzoomed.
 */
export function Stage({
  path,
  fallback,
  flip,
  grey,
  children,
  overlay
}: {
  path: string | null
  /** Kept copy, shown if the file at path is gone. */
  fallback?: string
  flip?: boolean
  grey?: boolean
  /** Controls shown at the bottom on hover. */
  children?: ReactNode
  /** Anything drawn over the image (rest screen, paused label). */
  overlay?: ReactNode
}) {
  const float = useApp((s) => s.float)
  const setFloat = useApp((s) => s.setFloat)
  const press = useRef<{ x: number; y: number; wx: number; wy: number; moved: boolean } | null>(null)
  const [shown, setShown] = useState(false)
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const zoom = usePanZoom(undefined, { buttons: float.on ? [1, 2] : [0, 1, 2] })
  const resetZoom = zoom.reset
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    resetZoom()
    setNatural(null)
  }, [path]) // eslint-disable-line react-hooks/exhaustive-deps
  const [view] = useReferenceView()
  useReferenceKeys(!!path)

  const keepShown = () => {
    clearTimeout(hideTimer.current)
    hideTimer.current = setTimeout(() => setShown(false), HIDE_AFTER_MS)
  }
  useEffect(() => () => clearTimeout(hideTimer.current), [])
  // Entering or leaving float mode starts with the controls hidden.
  useEffect(() => setShown(false), [float.on])

  const onPointerDown = (e: React.PointerEvent) => {
    if (!float.on || e.button !== 0) return
    if ((e.target as HTMLElement).closest('button, input, [data-no-drag]')) return
    press.current = { x: e.screenX, y: e.screenY, wx: window.screenX, wy: window.screenY, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (shown) keepShown()
    const p = press.current
    if (!p) return
    if (!p.moved && Math.hypot(e.screenX - p.x, e.screenY - p.y) < CLICK_SLOP) return
    p.moved = true
    if (!float.locked) window.api.moveWindow(p.wx + e.screenX - p.x, p.wy + e.screenY - p.y)
  }
  const onPointerUp = () => {
    const p = press.current
    press.current = null
    if (!p || p.moved) return
    setShown((v) => !v)
    keepShown()
  }

  const mode = !float.on ? 'hover' : shown && !float.clickThrough ? 'on' : 'off'
  const z = zoom.handlers

  return (
    <div
      data-controls={mode}
      className={`stage relative h-full w-full overflow-hidden bg-bg ${float.on && !float.locked ? 'cursor-move' : zoom.zoomed ? 'cursor-grab active:cursor-grabbing' : ''}`}
      onPointerDown={(e) => {
        onPointerDown(e)
        z.onPointerDown(e)
      }}
      onPointerMove={(e) => {
        onPointerMove(e)
        z.onPointerMove(e)
      }}
      onPointerUp={() => {
        onPointerUp()
        z.onPointerUp()
      }}
      onPointerCancel={() => {
        press.current = null
        z.onPointerCancel()
      }}
      onContextMenu={z.onContextMenu}
      onWheel={z.onWheel}
      onPointerLeave={() => float.on && !press.current && setShown(false)}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('button, input')) return
        // In float mode a double-click leaves it; otherwise it shows the whole image again.
        if (float.on) setFloat({ on: false })
        else resetZoom()
      }}
    >
      {path && (
        <div className="absolute inset-0" style={zoom.zoomed ? { transform: `translate(${zoom.view.x}px, ${zoom.view.y}px) scale(${zoom.view.scale})` } : undefined}>
          <img
            key={path}
            src={imageUrl(path, fallback)}
            alt="Reference"
            draggable={false}
            className="pose-in absolute inset-0 h-full w-full object-contain"
            style={{ transform: flip ? 'scaleX(-1)' : undefined, filter: referenceFilter(view, !!grey) }}
            onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          />
          {view.grid && <GridOverlay natural={natural} view={view} />}
        </div>
      )}
      {overlay}
      {path && zoom.zoomed && !float.on && <ZoomBadge scale={zoom.view.scale} onReset={resetZoom} />}
      {float.on && <FloatBar />}
      {children && (
        <div className={`reveal absolute inset-x-0 bottom-0 flex justify-center pt-10 ${float.on ? 'px-1.5 pb-2' : 'pb-4'}`}>
          {/* The floating window is often narrower than its buttons: they go on a second line instead of being cut off. */}
          <div className={`flex items-center gap-0.5 ${float.on ? 'flex-wrap justify-center' : ''} rounded-lg bg-surface/95 p-1 shadow-[0_6px_24px_rgba(0,0,0,0.35)] ring-1 ring-line`}>
            {children}
          </div>
        </div>
      )}
    </div>
  )
}

function FloatBar() {
  const float = useApp((s) => s.float)
  const setFloat = useApp((s) => s.setFloat)
  const hotkey = useApp((s) => s.settings.hotkeys.clickThrough)
  const notify = useApp((s) => s.notify)
  // While the slider moves it shows its own value, and the window gets at most
  // one change per frame (each step used to be a full float update).
  const [dragOpacity, setDragOpacity] = useState<number | null>(null)
  const frame = useRef(0)
  const pendingOpacity = useRef(float.opacity)
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  const changeOpacity = (value: number) => {
    setDragOpacity(value)
    pendingOpacity.current = value
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      setFloat({ opacity: pendingOpacity.current })
    })
  }
  const endOpacity = () => {
    if (dragOpacity === null) return
    cancelAnimationFrame(frame.current)
    frame.current = 0
    setFloat({ opacity: pendingOpacity.current })
    setDragOpacity(null)
  }

  return (
    <div className="reveal absolute right-2 top-2 flex items-center gap-0.5 rounded-lg bg-surface/95 p-1 ring-1 ring-line" data-no-drag>
      <IconButton label="Keep on top" active={float.alwaysOnTop} onClick={() => setFloat({ alwaysOnTop: !float.alwaysOnTop })}>
        <Pin size={16} />
      </IconButton>
      <label className="flex items-center px-1.5" title="Opacity">
        <span className="sr-only">Opacity</span>
        <input
          type="range"
          min={20}
          max={100}
          value={Math.round((dragOpacity ?? float.opacity) * 100)}
          onChange={(e) => changeOpacity(Number(e.target.value) / 100)}
          onPointerUp={endOpacity}
          onKeyUp={endOpacity}
          onBlur={endOpacity}
          className="h-1 w-20 accent-[var(--blue)]"
        />
      </label>
      <IconButton label="Lock position and size" active={float.locked} onClick={() => setFloat({ locked: !float.locked })}>
        <Lock size={16} />
      </IconButton>
      <IconButton
        label={`Click-through (${hotkey} turns it off)`}
        onClick={() => {
          setFloat({ clickThrough: true, locked: true })
          notify(`Click-through is on. Press ${hotkey.replace(/\+/g, ' + ')} to turn it off.`)
        }}
      >
        <Through size={16} />
      </IconButton>
      <IconButton label="Leave float mode" onClick={() => setFloat({ on: false })}>
        <Close size={16} />
      </IconButton>
    </div>
  )
}
