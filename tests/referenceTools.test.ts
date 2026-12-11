import { describe, expect, it } from 'vitest'
import { containRect, gridLines, referenceFilter, referenceView, simplifyBlur, valueTable, DEFAULT_REFERENCE_VIEW } from '../src/renderer/src/lib/referenceTools'

describe('valueTable', () => {
  it('splits black to white into the number of levels', () => {
    expect(valueTable(2)).toBe('0 1')
    expect(valueTable(3)).toBe('0 0.5 1')
    expect(valueTable(5)).toBe('0 0.25 0.5 0.75 1')
  })
  it('keeps the number of levels between 2 and 5', () => {
    expect(valueTable(1)).toBe('0 1')
    expect(valueTable(9).split(' ')).toHaveLength(5)
  })
})

describe('simplifyBlur', () => {
  it('is no blur at 0 and grows with each step', () => {
    expect(simplifyBlur(0)).toBe(0)
    expect(simplifyBlur(1)).toBeLessThan(simplifyBlur(2))
    expect(simplifyBlur(2)).toBeLessThan(simplifyBlur(3))
    expect(simplifyBlur(7)).toBe(simplifyBlur(3))
  })
})

describe('gridLines', () => {
  it('divides the image into equal parts, so cells have its shape', () => {
    const lines = gridLines(300, 600, { divisions: 3, square: false, diagonals: false })
    expect(lines).toHaveLength(4)
    expect(lines).toContainEqual({ x1: 100, y1: 0, x2: 100, y2: 600 })
    expect(lines).toContainEqual({ x1: 0, y1: 400, x2: 300, y2: 400 })
  })
  it('square cells follow the shorter side', () => {
    const lines = gridLines(300, 600, { divisions: 3, square: true, diagonals: false })
    const vertical = lines.filter((l) => l.x1 === l.x2)
    const horizontal = lines.filter((l) => l.y1 === l.y2)
    expect(vertical.map((l) => l.x1)).toEqual([100, 200])
    expect(horizontal.map((l) => Math.round(l.y1))).toEqual([100, 200, 300, 400, 500])
  })
  it('adds the two diagonals', () => {
    const lines = gridLines(100, 100, { divisions: 2, square: false, diagonals: true })
    expect(lines).toContainEqual({ x1: 0, y1: 0, x2: 100, y2: 100 })
    expect(lines).toContainEqual({ x1: 100, y1: 0, x2: 0, y2: 100 })
  })
  it('draws nothing before the image size is known', () => {
    expect(gridLines(0, 100, { divisions: 3, square: false, diagonals: false })).toEqual([])
  })
})

describe('containRect', () => {
  it('centres a tall image in a wide box', () => {
    expect(containRect(1000, 500, 100, 200)).toEqual({ left: 375, top: 0, width: 250, height: 500 })
  })
})

describe('referenceView', () => {
  it('fills in defaults and keeps values in range', () => {
    expect(referenceView(undefined)).toEqual(DEFAULT_REFERENCE_VIEW)
    const v = referenceView({ levels: 9, simplify: -2, divisions: 40, gridColor: 'red', gridOpacity: 3 })
    expect(v.levels).toBe(5)
    expect(v.simplify).toBe(0)
    expect(v.divisions).toBe(12)
    expect(v.gridColor).toBe(DEFAULT_REFERENCE_VIEW.gridColor)
    expect(v.gridOpacity).toBe(1)
  })
})

describe('referenceFilter', () => {
  it('values win over greyscale (they are grey already)', () => {
    expect(referenceFilter({ values: true }, true)).toBe('url(#reference-values)')
    expect(referenceFilter({ values: false }, true)).toBe('grayscale(1)')
    expect(referenceFilter({ values: false }, false)).toBeUndefined()
  })
})
