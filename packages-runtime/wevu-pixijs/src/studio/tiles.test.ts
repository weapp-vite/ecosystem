import { describe, expect, it } from 'vitest'
import { createSdfFont2D, createSkeleton2D, createTileMap2D } from './tiles'

const blue = { image: { width: 64, height: 16 }, frame: { x: 8, y: 0, width: 8, height: 16, anchor: { x: 0.5, y: 1 } } }
const gold = { image: { width: 24, height: 24 }, frame: { x: 0, y: 4, width: 12, height: 12 } }

describe('tile map', () => {
  it('culls on both axes, clips fractional scroll and changes atlas pages without leaving stale hits', () => {
    const map = createTileMap2D({
      columns: 3,
      rows: 2,
      tileWidth: 10,
      tileHeight: 20,
      atlas: [blue, gold],
      cells: [0, 1, 1, -1, 0, 1],
    })
    const { root } = map
    expect(map.update(0, 0, 10, 20)).toBe(1)
    expect(root.hitTest(0, 0)).toMatchObject(blue)
    expect(root.hitTest(10, 0)).toBeUndefined()
    expect(map.update(9.5, 19, 10, 20)).toBe(3)
    expect(root.hitTest(0.5, 0)).toMatchObject(gold)
    expect(root.hitTest(0.5, 1)).toMatchObject(blue)
    expect(root.hitTest(0, 1)).toBeUndefined()
    expect(root.hitTest(10, 1)).toBeUndefined()
    map.update(9, 19, 10, 20)
    expect(root.hitTest(0.5, 0)).toMatchObject(blue)
    map.set(0, 0, 1)
    map.set(1, 1, -1)
    expect(map.update(9, 19, 10, 20)).toBe(2)
    expect(root.hitTest(0.5, 0)).toMatchObject(gold)
    expect(root.hitTest(1, 1)).toBeUndefined()
    expect(map.update(2, 3, 0, 20)).toBe(0)
    expect(map.update(30, 0, 100, 100)).toBe(0)
    expect(root.hitTest(1, 1)).toBeUndefined()
  })

  it('defers vector construction until entry, then rebuilds a failed viewport without orphan nodes', () => {
    let ready = false
    const map = createTileMap2D({
      columns: 2,
      rows: 1,
      tileWidth: 16,
      tileHeight: 16,
      atlas: [blue, (tile) => {
        tile.rect({ width: 16, height: 16, color: 'red' })
        if (!ready) {
          throw new Error('Tile unavailable')
        }
      }],
      cells: [0, 1],
    })
    expect(map.update(0, 0, 16, 16)).toBe(1)
    expect(() => map.update(16, 0, 16, 16)).toThrow('Tile unavailable')
    ready = true
    map.update(16, 0, 16, 16)
    expect(map.root.hitTest(0, 0)).toMatchObject({ color: 'red' })
    map.set(1, 0, -1)
    map.update(16, 0, 16, 16)
    expect(map.root.hitTest(0, 0)).toBeUndefined()
  })

  it('shows only intersecting vector tiles for a camera outside the world and rejects aliased edits', () => {
    const map = createTileMap2D({
      columns: 2,
      rows: 2,
      tileWidth: 12,
      tileHeight: 12,
      atlas: [tile => tile.rect({ width: 12, height: 12, color: 'teal' }), blue],
      cells: [0, 1, 1, 0],
    })
    expect(map.update(-4, -3, 16, 15)).toBe(1)
    expect(map.root.hitTest(3, 3)).toBeUndefined()
    expect(map.root.hitTest(4, 3)).toMatchObject({ color: 'teal' })
    expect(() => map.set(2, 0, 0)).toThrow(RangeError)
    expect(map.get(0, 1)).toBe(1)
    expect(() => map.set(0, 0, 2)).toThrow(RangeError)
    expect(() => map.set(0, 0, 0.5)).toThrow(RangeError)
    expect(map.get(0, 0)).toBe(0)
    map.set(0, 0, 1)
    map.update(-4, -3, 16, 15)
    expect(map.root.hitTest(4, 3)).toMatchObject(blue)
    map.set(0, 0, -1)
    map.update(-4, -3, 16, 15)
    expect(map.root.hitTest(4, 3)).toBeUndefined()
  })
})

describe('skeleton animation', () => {
  it('composes scaled parent rotation with a separately keyed child and a sprite anchor across seeks', () => {
    const rig = createSkeleton2D([
      { x: 10, scaleX: 2, rotation: [{ at: 0, value: 0 }, { at: 1, value: Math.PI }] },
      { parent: 0, x: [{ at: 0, value: 2, ease: p => p * p }, { at: 1, value: 10 }] },
      { parent: 1, y: 5 },
    ], 2)
    const sprite = rig.bones[2].sprite(blue.image, { x: 1, frame: blue.frame })
    expect(sprite.toGlobal(0, 0)).toEqual({ x: 16, y: 5 })
    for (const seconds of [3, -1, 1]) {
      rig.sample(seconds)
      const point = sprite.toGlobal(0, 0)
      expect(point.x).toBeCloseTo(5)
      expect(point.y).toBeCloseTo(10)
      expect(rig.root.hitTest(6, 10)).toBe(sprite)
    }
    rig.sample(2)
    expect(sprite.toGlobal(0, 0)).toEqual({ x: 16, y: 5 })
  })

  it('holds a one-shot pose at either end and rejects parent cycles', () => {
    const rig = createSkeleton2D([{ y: [{ at: 0, value: 3 }, { at: 1, value: -4 }] }], 1, false)
    rig.sample(2.2)
    expect(rig.bones[0].y).toBe(-4)
    rig.sample(-1)
    expect(rig.bones[0].y).toBe(3)
    expect(() => createSkeleton2D([{ parent: 1 }, { parent: 0 }], 1)).toThrow(RangeError)
    expect(() => createSkeleton2D([], 0)).toThrow(RangeError)
  })
})

describe('analytic SDF font', () => {
  it('samples diagonal strokes and round caps, advances spaces, preserves caller alpha and scales glyphs', () => {
    const glyphs = { '斜': { advance: 6, strokes: [[0.5, 0.5, 3.5, 3.5]] }, ' ': { advance: 2, strokes: [] } }
    const pixels = new Map<string, number>()
    const context = {
      globalAlpha: 0.5,
      fillRect(x: number, y: number, width: number) {
        for (let i = 0; i < width; i++) {
          pixels.set(`${x + i},${y}`, this.globalAlpha)
        }
      },
    }
    const font = createSdfFont2D(glyphs, 1, 1)
    expect(font.draw(context, '斜 斜', 1, 2)).toBe(14)
    expect(pixels.get('1,2')).toBe(0.5)
    expect(pixels.get('2,2')).toBeCloseTo(0.44, 1)
    expect(pixels.get('5,5')).toBe(0.25)
    expect(pixels.has('6,6')).toBe(false)
    expect(pixels.get('9,2')).toBe(0.5)
    expect(context.globalAlpha).toBe(0.5)
    pixels.clear()
    createSdfFont2D(glyphs, 2, 1).draw(context, '斜', 1, 2)
    expect(pixels.get('8,9')).toBe(0.5)
    expect(() => font.draw(context, '斜?', 0, 0)).toThrow(RangeError)
    expect(context.globalAlpha).toBe(0.5)
  })
})
