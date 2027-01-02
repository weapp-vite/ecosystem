import { expect, it } from 'vitest'
import { createHeightfield3D, createTriangleMesh3D } from '../studio/surfaces/mesh'
import { buildTerrainMesh, createIslandTerrain, readTerrain, sculptTerrain, terrainHeight } from './terrain'

function input() {
  return {
    size: 3,
    cellSize: 0.5,
    heights: [0, 1, 2, 3, -4, 5, 6, 7, 8],
    paint: ['auto', 'grass', 'sand', 'rock', 'snow', 'auto', 'auto', 'auto', 'auto'],
  }
}

it('isolates imported layers, ignores metadata and rejects holes and invalid vertices', () => {
  const raw = input()
  const grid = readTerrain({ ...raw, editor: true })
  raw.heights[0] = 12
  raw.paint[1] = 'mud'
  expect(grid).toEqual(input())
  expect(readTerrain(grid)).toBe(grid)
  expect(Object.isFrozen(grid)).toBe(true)
  expect(Object.isFrozen(grid.heights)).toBe(true)
  expect(Object.isFrozen(grid.paint)).toBe(true)
  expect(() => readTerrain({ ...input(), heights: raw.heights })).toThrow(RangeError)
  expect(() => readTerrain({ ...input(), paint: raw.paint })).toThrow(RangeError)
  const sparse = [0]
  sparse.length = 9
  expect(() => readTerrain({ ...input(), heights: sparse })).toThrow(RangeError)
  expect(() => readTerrain({ ...input(), cellSize: Number.NaN })).toThrow(RangeError)
})

it('keeps the center dry and the entire border submerged for seeded islands', () => {
  const island = createIslandTerrain(47)
  expect(createIslandTerrain(47)).toEqual(island)
  expect(createIslandTerrain(48).heights).not.toEqual(island.heights)
  expect(terrainHeight(island, 0, 0)).toBeGreaterThan(0)
  expect(Math.max(...island.heights)).toBeGreaterThan(2.5)
  expect(Math.max(...island.heights)).toBeLessThan(3.5)
  const last = island.size - 1
  const border = island.heights.filter((_, i) => i < island.size || i >= last * island.size || i % island.size === 0 || i % island.size === last)
  expect(Math.max(...border)).toBeLessThan(0)
})

it('matches collision heights and face normals on both sides of the diagonal and at outer edges', () => {
  const grid = readTerrain(input())
  const mesh = buildTerrainMesh(grid)
  expect([...mesh.paint.slice(0, 6)]).toEqual([0, 3, 1, 1, 3, 4])
  const surface = createTriangleMesh3D(mesh.positions, mesh.indices)
  const field = createHeightfield3D(grid.heights, grid.size, grid.cellSize)
  for (const [x, z] of [[-0.4, -0.3], [-0.1, -0.2], [-0.25, -0.25], [0.5, 0.25], [0.5, 0.5]] as const) {
    const hit = surface.raycast([x, 10, z], [0, -1, 0])!
    const expected = field.raycast([x + 0.5, 10, z + 0.5], [0, -1, 0])!
    expect(hit.point[1]).toBeCloseTo(expected.point[1])
    expect(terrainHeight(grid, x, z)).toBeCloseTo(expected.point[1])
    for (let axis = 0; axis < 3; axis++) {
      expect(mesh.normals[hit.triangle * 9 + axis]).toBeCloseTo(hit.normal[axis]!)
    }
  }
  expect(terrainHeight(grid, 0.5001, 0)).toBeUndefined()
})

it('covers sparse edge drags once, clips outside samples, and preserves unedited layers', () => {
  const grid = readTerrain(input())
  const a = { x: -1, z: 0.5 }
  const b = { x: 1, z: 0.5 }
  const raised = sculptTerrain(grid, [a, b, a], { mode: 'raise', radius: 0.2, strength: 1 })
  expect(raised.heights).toEqual([0, 1, 2, 3, -4, 5, 7, 8, 8])
  expect(grid).toEqual(input())
  const painted = sculptTerrain(raised, [a, b], { mode: 'paint', radius: 0.2, paint: 'sand' })
  expect(painted.paint.slice(-3)).toEqual(['sand', 'sand', 'sand'])
  expect(painted.heights).toBe(raised.heights)
  expect(() => sculptTerrain(grid, Array.from<typeof a>({ length: 513 }).fill(a), { mode: 'raise', radius: 1 })).toThrow(RangeError)
})

it('smooths from the original neighborhood without wrapping rows and flattens to the stroke origin', () => {
  const grid = readTerrain(input())
  const path = [{ x: 0.5, z: -0.5 }, { x: 0.5, z: 0.5 }]
  const smooth = sculptTerrain(grid, path, { mode: 'smooth', radius: 0.25 })
  expect(smooth.heights[2]).toBe(1)
  expect(smooth.heights[5]).toBeCloseTo(19 / 6)
  const flat = sculptTerrain(grid, path, { mode: 'flatten', radius: 0.25 })
  expect(flat.heights).toEqual([0, 1, 2, 3, -4, 2, 6, 7, 2])
})
