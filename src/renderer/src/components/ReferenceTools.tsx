// Values and Grid over a reference (see lib/referenceTools.ts): the SVG
// filter, the grid overlay, the toolbar buttons with their options, and the
// keys (V for values, Ctrl+' for the grid, as in Photoshop).
// Settings are saved, so a tool stays on from pose to pose and session to session.

import { useEffect, useRef, useState } from 'react'
import type { ReferenceView } from '@shared/types'
import {
  containRect,
  DIVISIONS,
  GRID_COLORS,
  gridLines,
  LEVELS,
  referenceView,
  SIMPLIFY,
  simplifyBlur,
  valueTable,
  VALUES_FILTER_ID
} from '../lib/referenceTools'
import { useApp } from '../store'
import { Chevron, Grid, Values } from './Icons'
import { IconButton } from './ui'

export function useReferenceView(): [ReferenceView, (patch: Partial<ReferenceView>) => void] {
  const saved = useApp((s) => s.settings.reference)
  const view = referenceView(saved)
  const set = (patch: Partial<ReferenceView>) => {
    const { settings, updateSettings } = useApp.getState()
    updateSettings({ reference: { ...referenceView(settings.reference), ...patch } })
  }
  return [view, set]
}

/** The one SVG filter Values uses; mounted once for the whole app. */
export function ValueFilter() {
  const [view] = useReferenceView()
  const table = valueTable(view.levels)
  const blur = simplifyBlur(view.simplify)
  return (
    <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
      <filter id={VALUES_FILTER_ID} colorInterpolationFilters="sRGB">
        {blur > 0 && <feGaussianBlur stdDeviation={blur} />}
        {/* Brightness as you see it (Rec. 709 weights), then n flat steps. */}
        <feColorMatrix type="matrix" values="0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0 0 0 1 0" />
        <feComponentTransfer>
          <feFuncR type="discrete" tableValues={table} />
          <feFuncG type="discrete" tableValues={table} />
          <feFuncB type="discrete" tableValues={table} />
        </feComponentTransfer>
      </filter>
    </svg>
  )
}

/**
 * The grid, over the part of its box the image fills (object-fit: contain).
 * Put it next to the <img>, inside the same zoomed layer, so it zooms with it.
 * Lines stay one pixel thick at any zoom.
 */
export function GridOverlay({ natural, view }: { natural: { w: number; h: number } | null; view: ReferenceView }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const rect = natural && size ? containRect(size.w, size.h, natural.w, natural.h) : null
  const lines = rect ? gridLines(rect.width, rect.height, view) : []
  return (
    <div ref={box} className="pointer-events-none absolute inset-0" data-grid>
      {rect && rect.width > 0 && (
        <svg
          className="absolute overflow-visible"
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
          viewBox={`0 0 ${rect.width} ${rect.height}`}
          aria-hidden="true"
        >
          <g stroke={view.gridColor} strokeOpacity={view.gridOpacity} strokeWidth={1} vectorEffect="non-scaling-stroke">
            <rect x={0} y={0} width={rect.width} height={rect.height} fill="none" vectorEffect="non-scaling-stroke" />
            {lines.map((l, i) => (
              <line key={i} {...l} vectorEffect="non-scaling-stroke" />
            ))}
          </g>
        </svg>
      )}
    </div>
  )
}

/** V turns Values on and off; Ctrl+' the grid. Not while typing. */
export function useReferenceKeys(enabled = true) {
  const [, set] = useReferenceView()
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return
      const v = referenceView(useApp.getState().settings.reference)
      if (e.key.toLowerCase() === 'v' && !e.ctrlKey && !e.altKey && !e.metaKey) set({ values: !v.values })
      else if (e.key === "'" && e.ctrlKey && !e.altKey) {
        e.preventDefault()
        set({ grid: !v.grid })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** Values and Grid buttons for a toolbar, and a small panel with their options. */
export function ReferenceToolButtons({ up = true }: { up?: boolean }) {
  const [view, set] = useReferenceView()
  const [open, setOpen] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), setOpen(false))
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const chip = (on: boolean) =>
    `h-7 min-w-7 rounded-md px-2 text-[12.5px] ring-1 transition-colors ${on ? 'bg-blue-soft text-blue ring-blue' : 'text-ink ring-line hover:ring-muted'}`

  return (
    <span className="relative inline-flex items-center" ref={panel} data-no-drag>
      <IconButton label={`Values: ${view.levels} greys (V)`} active={view.values} onClick={() => set({ values: !view.values })}>
        <Values size={17} />
      </IconButton>
      <IconButton label="Grid (Ctrl+')" active={view.grid} onClick={() => set({ grid: !view.grid })}>
        <Grid size={17} />
      </IconButton>
      <IconButton label="Values and grid options" active={open} className="!w-6" onClick={() => setOpen((v) => !v)}>
        <Chevron size={14} className={up ? '' : 'rotate-180'} />
      </IconButton>
      {open && (
        <div
          role="dialog"
          aria-label="Values and grid options"
          className={`absolute ${up ? 'bottom-full mb-2' : 'top-full mt-2'} left-1/2 z-30 grid w-[280px] -translate-x-1/2 gap-3 rounded-lg bg-surface p-3.5 text-[12.5px] shadow-[0_8px_30px_rgba(0,0,0,0.4)] ring-1 ring-line`}
          onPointerDown={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
        >
          <div className="grid gap-1.5">
            <div className="text-muted">Values: greys</div>
            <div className="flex gap-1">
              {LEVELS.map((n) => (
                <button key={n} type="button" aria-label={`${n} greys`} aria-pressed={view.levels === n} className={chip(view.levels === n)} onClick={() => set({ levels: n, values: true })}>
                  {n}
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-1.5">
            <div className="text-muted">Simplify (blur first, like squinting)</div>
            <div className="flex gap-1">
              {SIMPLIFY.map((n) => (
                <button key={n} type="button" aria-label={n === 0 ? 'No simplifying' : `Simplify ${n}`} aria-pressed={view.simplify === n} className={chip(view.simplify === n)} onClick={() => set({ simplify: n, values: true })}>
                  {n === 0 ? 'Off' : n}
                </button>
              ))}
            </div>
          </div>
          <div className="h-px bg-line" />
          <div className="grid gap-1.5">
            <div className="text-muted">Grid: {view.square ? 'square cells across the shorter side' : 'equal parts across and down'}</div>
            <div className="flex flex-wrap gap-1">
              {DIVISIONS.map((n) => (
                <button key={n} type="button" aria-label={view.square ? `${n} square cells across` : `Grid ${n} by ${n}`} aria-pressed={view.divisions === n} className={chip(view.divisions === n)} onClick={() => set({ divisions: n, grid: true })}>
                  {view.square ? n : `${n}×${n}`}
                </button>
              ))}
            </div>
            <div className="flex gap-1">
              <button type="button" aria-pressed={view.square} className={chip(view.square)} onClick={() => set({ square: !view.square, grid: true })}>
                Square cells
              </button>
              <button type="button" aria-pressed={view.diagonals} className={chip(view.diagonals)} onClick={() => set({ diagonals: !view.diagonals, grid: true })}>
                Diagonals
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              {GRID_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Grid color ${c}`}
                  aria-pressed={view.gridColor === c}
                  onClick={() => set({ gridColor: c, grid: true })}
                  className={`h-6 w-6 rounded-full ring-2 ${view.gridColor === c ? 'ring-blue' : 'ring-line'}`}
                  style={{ background: c }}
                />
              ))}
              <label className="ml-2 flex flex-1 items-center gap-2 text-muted">
                <span className="sr-only">Grid opacity</span>
                <input
                  type="range"
                  min={15}
                  max={100}
                  value={Math.round(view.gridOpacity * 100)}
                  onChange={(e) => set({ gridOpacity: Number(e.target.value) / 100, grid: true })}
                  className="h-1 w-full accent-[var(--blue)]"
                  aria-label="Grid opacity"
                />
              </label>
            </div>
          </div>
        </div>
      )}
    </span>
  )
}
