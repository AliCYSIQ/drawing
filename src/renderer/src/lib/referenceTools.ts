// Values and Grid: two ways of looking at a reference, shared by every place
// that shows one (sessions, memory study, the image viewer, Review).
//
// Values groups the picture into a few flat greys (2 = light and shadow, a
// silhouette; 3–5 = more steps), optionally simplified first by a small
// blur, like squinting. It is an SVG filter on the <img>, so it costs no
// image processing in the app and follows zoom, flip and float mode.
//
// Grid divides the image itself (not the window) into equal parts, the way
// you would divide your page, so proportions can be carried over.

import type { ReferenceView } from '@shared/types'

export const DEFAULT_REFERENCE_VIEW: ReferenceView = {
  values: false,
  levels: 3,
  simplify: 0,
  grid: false,
  divisions: 3,
  square: false,
  diagonals: false,
  gridColor: '#ff3b30',
  gridOpacity: 0.7
}

export const LEVELS = [2, 3, 4, 5] as const
export const SIMPLIFY = [0, 1, 2, 3] as const
export const DIVISIONS = [2, 3, 4, 6, 8] as const
export const GRID_COLORS = ['#ff3b30', '#0a84ff', '#30d158', '#ffffff', '#000000'] as const

/** Settings as saved, with anything missing or out of range set to its default. */
export function referenceView(saved: Partial<ReferenceView> | undefined): ReferenceView {
  const v = { ...DEFAULT_REFERENCE_VIEW, ...saved }
  const clampInt = (n: unknown, lo: number, hi: number, def: number) =>
    typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : def
  return {
    values: !!v.values,
    levels: clampInt(v.levels, 2, 5, DEFAULT_REFERENCE_VIEW.levels),
    simplify: clampInt(v.simplify, 0, 3, 0),
    grid: !!v.grid,
    divisions: clampInt(v.divisions, 2, 12, DEFAULT_REFERENCE_VIEW.divisions),
    square: !!v.square,
    diagonals: !!v.diagonals,
    gridColor: typeof v.gridColor === 'string' && /^#[0-9a-f]{6}$/i.test(v.gridColor) ? v.gridColor : DEFAULT_REFERENCE_VIEW.gridColor,
    gridOpacity: typeof v.gridOpacity === 'number' ? Math.min(1, Math.max(0.15, v.gridOpacity)) : DEFAULT_REFERENCE_VIEW.gridOpacity
  }
}

/**
 * The grey each step maps to, for feComponentTransfer type="discrete":
 * n equal ranges of brightness, from black to white.
 */
export function valueTable(levels: number): string {
  const n = Math.min(5, Math.max(2, Math.round(levels)))
  return Array.from({ length: n }, (_, i) => +(i / (n - 1)).toFixed(4)).join(' ')
}

/** Blur before grouping, in CSS pixels of the shown image: 0, then a little more each step. */
export function simplifyBlur(simplify: number): number {
  return [0, 1.5, 3, 6][Math.min(3, Math.max(0, Math.round(simplify)))]
}

export interface Line {
  x1: number
  y1: number
  x2: number
  y2: number
}

/**
 * Grid lines over an image of width × height (any unit).
 * Equal parts: `divisions` columns and rows, so cells have the image's shape.
 * Square: cells as wide as the shorter side divided by `divisions`, from the
 * top-left corner. Diagonals: corner to corner, across the whole image.
 */
export function gridLines(width: number, height: number, opts: Pick<ReferenceView, 'divisions' | 'square' | 'diagonals'>): Line[] {
  if (!(width > 0) || !(height > 0)) return []
  const n = Math.max(2, Math.round(opts.divisions))
  const lines: Line[] = []
  if (opts.square) {
    const cell = Math.min(width, height) / n
    for (let x = cell; x < width - 1e-6; x += cell) lines.push({ x1: x, y1: 0, x2: x, y2: height })
    for (let y = cell; y < height - 1e-6; y += cell) lines.push({ x1: 0, y1: y, x2: width, y2: y })
  } else {
    for (let i = 1; i < n; i++) {
      const x = (width * i) / n
      const y = (height * i) / n
      lines.push({ x1: x, y1: 0, x2: x, y2: height }, { x1: 0, y1: y, x2: width, y2: y })
    }
  }
  if (opts.diagonals) lines.push({ x1: 0, y1: 0, x2: width, y2: height }, { x1: width, y1: 0, x2: 0, y2: height })
  return lines
}

/** Where an image sits in a box with object-fit: contain. */
export function containRect(boxW: number, boxH: number, nw: number, nh: number): { left: number; top: number; width: number; height: number } {
  if (!(nw > 0) || !(nh > 0) || !(boxW > 0) || !(boxH > 0)) return { left: 0, top: 0, width: 0, height: 0 }
  const scale = Math.min(boxW / nw, boxH / nh)
  const width = nw * scale
  const height = nh * scale
  return { left: (boxW - width) / 2, top: (boxH - height) / 2, width, height }
}

/** The id of the one SVG filter Values uses (see ValueFilter). */
export const VALUES_FILTER_ID = 'reference-values'

/** CSS filter for a reference: Values (which is grey already), or greyscale, or nothing. */
export function referenceFilter(view: Pick<ReferenceView, 'values'>, grey: boolean): string | undefined {
  if (view.values) return `url(#${VALUES_FILTER_ID})`
  return grey ? 'grayscale(1)' : undefined
}
