import type { Plant, PlantKind } from './flora'
import type { GroundPoint, TerrainGrid, TerrainPaint } from './terrain'
import { describe, expect, it } from 'vitest'
import { buildPlantMesh, paintPlants, readPlants } from './flora'

function field(height: (x: number, z: number) => number, size = 13): TerrainGrid {
  const half = (size - 1) / 2
  return {
    size,
    cellSize: 1,
    heights: Array.from({ length: size * size }, (_, i) => height(i % size - half, Math.floor(i / size) - half)),
    paint: Array.from<TerrainPaint>({ length: size * size }).fill('auto'),
  }
}

const flat = field(() => 1)
const center = { x: 0, z: 0 }
const tree: Plant = { ...center, kind: 'pine', yaw: 0, scale: 1 }
const tap = { kind: 'pine', radius: 0.25, density: 1 } as const

describe('landscape planting', () => {
  it('isolates canonical records and rejects malformed snapshots, including on a smaller grid', () => {
    const input = [{ ...tree, x: -6, z: 6, scale: 1.8, y: 5 }]
    const plants = readPlants(input, flat)
    input[0]!.x = 4
    expect(plants).toEqual([{ ...tree, x: -6, z: 6, scale: 1.8 }])
    expect(Object.isFrozen(plants) && Object.isFrozen(plants[0])).toBe(true)
    expect(() => readPlants(plants, field(() => 1, 3))).toThrow(RangeError)
    for (const bad of [{ kind: 'oak' }, { x: NaN }, { z: 6.01 }, { scale: 0.49 }, { scale: 1.81 }, { yaw: Infinity }]) {
      expect(() => readPlants([{ ...tree, ...bad }], flat)).toThrow(RangeError)
    }
    expect(() => readPlants(Array.from<Plant>({ length: 385 }).fill(tree), flat)).toThrow(RangeError)
  })

  it('replays seeded strokes independent of intermediate pointer events and respects the canopy gap', () => {
    const brush = { ...tap, radius: 2, density: 12 }
    const line = [{ x: -3, z: 0 }, { x: 3, z: 0 }]
    const trees = paintPlants(flat, [], line, brush, 21, 0)
    expect(trees[0]).toMatchObject(line[0]!)
    expect(trees.some(p => p.x > 1 && p.z !== 0)).toBe(true)
    expect(paintPlants(flat, [], [line[0]!, center, line[1]!], brush, 21, 0)).toEqual(trees)
    expect(paintPlants(flat, [], line, brush, 22, 0)).not.toEqual(trees)
    for (const p of trees) {
      for (const q of trees) {
        if (p !== q) {
          expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThanOrEqual(0.4 * (p.scale + q.scale))
        }
      }
    }
    expect(paintPlants(flat, trees, [line[0]!], { ...tap, kind: 'grass' }, 5, 0)).toEqual(trees)
  })

  it('rejects steep ridges and submerged taps but erases hidden plants along a sparse segment', () => {
    const ridge = field(x => Math.max(0, 3 - 2 * Math.abs(x)))
    expect(paintPlants(ridge, [], [center], tap, 0, 0)).toEqual([])
    expect(paintPlants(flat, [], [center], tap, 0, 1)).toEqual([])
    const survivor = { ...tree, z: 2 }
    const stroke = [{ x: -4, z: 0 }, { x: 4, z: 0 }]
    expect(paintPlants(flat, [tree, survivor], stroke, { ...tap, kind: 'erase' }, 1, 2)).toEqual([survivor])
  })

  it('reports invalid strokes and brushes even when no planting would occur', () => {
    for (const bad of [{ density: 1.5 }, { density: 0 }, { density: 13 }, { radius: 0.24 }, { radius: 5.01 }]) {
      expect(() => paintPlants(flat, [], [], { ...tap, ...bad }, 1, 0)).toThrow(RangeError)
    }
    expect(() => paintPlants(flat, [], Array.from<GroundPoint>({ length: 513 }).fill(center), tap, 1, 0)).toThrow(RangeError)
    expect(() => paintPlants(flat, [], [center, { x: 0, z: NaN }], tap, 1, 0)).toThrow(RangeError)
    expect(() => paintPlants(flat, [], [center], tap, NaN, 0)).toThrow(RangeError)
    expect(() => paintPlants(flat, [], [center], tap, 1, Infinity)).toThrow(RangeError)
  })
})

describe('plant mesh', () => {
  it('samples interpolated ground on every rebuild and restores plants after the water recedes', () => {
    const slope = field((x, z) => 2 + x / 4 + z / 2)
    const plants = paintPlants(slope, [], [{ x: 0.5, z: 0.25 }], tap, 9, 0)
    const original = buildPlantMesh(slope, plants, 0)
    expect(original.count).toBe(1)
    const ys = original.positions.filter((_, i) => i % 3 === 1)
    expect(Math.min(...ys)).toBe(2.25)
    expect(buildPlantMesh(slope, plants, 2.25)).toMatchObject({ count: 0, indices: new Uint16Array() })
    expect(buildPlantMesh(slope, plants, 1).positions).toEqual(original.positions)
    const lowered = buildPlantMesh(flat, plants, 0)
    expect(Math.min(...lowered.positions.filter((_, i) => i % 3 === 1))).toBe(1)
    const mixed = buildPlantMesh(slope, [{ ...tree, z: -3 }, ...plants], 1)
    expect(mixed).toEqual(original)
  })

  it.each<PlantKind>(['pine', 'broadleaf', 'grass'])('emits unit normals and anchored wind weights for %s', (kind) => {
    const { positions, normals, colors, indices } = buildPlantMesh(flat, [{ ...tree, kind, yaw: 0.8 }], 0)
    expect(colors.every(channel => channel >= 0 && channel <= 1)).toBe(true)
    expect(indices.length % 3).toBe(0)
    expect(indices.every(index => index < positions.length / 3)).toBe(true)
    let top = 0
    let wind = 0
    for (let i = 0; i < positions.length / 3; i++) {
      const height = positions[i * 3 + 1]! - 1
      const weight = colors[i * 4 + 3]!
      if (height === 0) {
        expect(weight).toBe(0)
      }
      if (height > top) {
        top = height
        wind = weight
      }
      expect(Math.hypot(normals[i * 3]!, normals[i * 3 + 1]!, normals[i * 3 + 2]!)).toBeCloseTo(1, 5)
    }
    expect(wind).toBeGreaterThan(0.5)
    expect(top).toBeGreaterThan(kind === 'grass' ? 0.1 : 1.2)
    expect(top).toBeLessThan(kind === 'grass' ? 0.6 : 1.9)
  })

  it('stops at 384 plants without wrapping WebGL 1 indices or blocking erasure', () => {
    const large = field(() => 1, 65)
    const forest = Array.from({ length: 383 }, (_, i): Plant => ({ ...tree, kind: 'broadleaf', x: i % 24 * 2 - 24, z: Math.floor(i / 24) * 2 - 16 }))
    const target = { x: 28, z: 28 }
    const full = paintPlants(large, forest, [target], { kind: 'broadleaf', radius: 5, density: 12 }, 1, 0)
    const mesh = buildPlantMesh(large, full, 0)
    expect(mesh.count).toBe(384)
    expect(mesh.indices).toBeInstanceOf(Uint16Array)
    expect(mesh.positions.length / 3).toBeLessThanOrEqual(65535)
    expect(mesh.indices.reduce((max, i) => Math.max(max, i), 0)).toBe(mesh.positions.length / 3 - 1)
    expect(paintPlants(large, full, [target], { ...tap, kind: 'erase' }, 1, 0)).toEqual(forest)
  })
})
