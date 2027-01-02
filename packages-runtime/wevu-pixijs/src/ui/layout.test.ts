import type { UIFrame, UILayout } from './layout'
import { describe, expect, it } from 'vitest'
import { layoutUI } from './layout'

const viewport = { x: 20, y: 30, width: 320, height: 400 }

describe('layoutUI', () => {
  it('fits a flexible list and equal footer buttons between fixed screen edges in layer coordinates', () => {
    const frames: UIFrame[] = []
    const apply = (frame: UIFrame) => frames.push(frame)
    const button = { grow: 1, apply }
    layoutUI(viewport, {
      width: 100,
      padding: 10,
      gap: 8,
      apply,
      children: [
        { height: 40, apply },
        { grow: 1, apply },
        { height: 44, direction: 'row', gap: 12, children: [button, button] },
      ],
    })
    expect(frames).toEqual([
      viewport,
      { x: 30, y: 40, width: 300, height: 40 },
      { x: 30, y: 88, width: 300, height: 280 },
      { x: 30, y: 376, width: 144, height: 44 },
      { x: 186, y: 376, width: 144, height: 44 },
    ])
  })

  it('recomputes weighted growth above base sizes on resize without changing previous frames', () => {
    const frames: UIFrame[] = []
    const apply = (frame: UIFrame) => frames.push(frame)
    const root: UILayout = {
      direction: 'row',
      justify: 'end',
      gap: 10,
      children: [{ width: 30, grow: 1, apply }, { grow: 3, apply }],
    }
    layoutUI(viewport, root)
    layoutUI({ x: -20, y: 0, width: 160, height: 48 }, root)
    expect(frames).toEqual([
      { x: 20, y: 30, width: 100, height: 400 },
      { x: 130, y: 30, width: 210, height: 400 },
      { x: -20, y: 0, width: 60, height: 48 },
      { x: 50, y: 0, width: 90, height: 48 },
    ])
  })

  it('reduces gaps before shrinking fixed items and caps padding and cross sizes on tiny screens', () => {
    const frames: UIFrame[] = []
    const apply = (frame: UIFrame) => frames.push(frame)
    const root: UILayout = {
      padding: 4,
      gap: 10,
      children: [{ height: 40, width: 100, apply }, { grow: 1, apply }, { height: 20, apply }],
    }
    layoutUI({ x: 0, y: 0, width: 60, height: 76 }, root)
    layoutUI({ x: 0, y: 0, width: 6, height: 38 }, root)
    expect(frames).toEqual([
      { x: 4, y: 4, width: 52, height: 40 },
      { x: 4, y: 48, width: 52, height: 0 },
      { x: 4, y: 52, width: 52, height: 20 },
      { x: 3, y: 4, width: 0, height: 20 },
      { x: 3, y: 24, width: 0, height: 0 },
      { x: 3, y: 24, width: 0, height: 10 },
    ])
  })

  it('distributes surplus between controls and aligns each against the far edge', () => {
    const frames: UIFrame[] = []
    const apply = (frame: UIFrame) => frames.push(frame)
    layoutUI(viewport, {
      justify: 'space-between',
      align: 'end',
      padding: 10,
      gap: 8,
      children: [{ width: 90, height: 40, apply }, { width: 80, height: 20, apply }, { width: 60, height: 40, apply }],
    })
    expect(frames).toEqual([
      { x: 240, y: 40, width: 90, height: 40 },
      { x: 250, y: 220, width: 80, height: 20 },
      { x: 270, y: 380, width: 60, height: 40 },
    ])
  })

  it.each([
    ['center', 'center', 160, 180],
    ['end', 'start', 300, 30],
    ['space-between', 'stretch', 20, 30],
  ] as const)('applies %s justification and %s alignment to one explicitly sized child', (justify, align, x, y) => {
    const frames: UIFrame[] = []
    layoutUI(viewport, {
      direction: 'row',
      justify,
      align,
      children: [{ width: 40, height: 100, apply: frame => frames.push(frame) }],
    })
    expect(frames).toEqual([{ x, y, width: 40, height: 100 }])
  })

  it('rejects invalid geometry and malformed descendants before committing any part of a layout', () => {
    const frames: UIFrame[] = []
    const apply = (frame: UIFrame) => frames.push(frame)
    const cycle: UILayout = {}
    cycle.children = [cycle]
    for (const invalid of [
      { height: -1 },
      { width: Number.NaN },
      { padding: Infinity },
      { gap: -1 },
      { grow: -1 },
      { grow: null },
      { direction: 'grid' },
      { justify: 'stretch' },
      { align: 'space-between' },
      { children: {} },
      { children: [{ grow: Number.MAX_VALUE }, { grow: Number.MAX_VALUE }] },
      { apply: false },
      null,
      [],
      cycle,
    ]) {
      const root: UILayout = { apply, children: [{ height: 20, apply }, { children: [invalid as UILayout] }] }
      expect(() => layoutUI(viewport, root)).toThrow(/UI layout/)
    }
    for (const invalid of [{ x: Infinity }, { y: Number.NaN }, { width: -1 }, { height: Infinity }]) {
      expect(() => layoutUI({ ...viewport, ...invalid }, { apply })).toThrow(RangeError)
    }
    expect(frames).toEqual([])
  })
})
