import type { XYZ } from '../3d/rotationTypes'
import { expect, it } from 'vitest'
import { add, cross, dot } from '../3d/rigidMath'
import { solidHull, splitHull } from './solid'

const tetra = [[0, 0, 0], [2, 0, 0], [0, 4, 0], [0, 0, 6]] as const
const box = [
  [-1, -2, -3],
  [-1, -2, 3],
  [-1, 2, -3],
  [-1, 2, 3],
  [1, -2, -3],
  [1, -2, 3],
  [1, 2, -3],
  [1, 2, 3],
] as const

it('integrates the full uniform tetrahedron tensor independently of translation and point order', () => {
  const offset = 2 ** 42
  const points = [...tetra].reverse().map(([x, y, z]): XYZ => [x + offset, y - offset, z + offset])
  const { center, volume, inertia, inverseInertia } = solidHull(points, 20)
  expect(center).toEqual([offset + 0.5, -offset + 1, offset + 1.5])
  expect(volume).toBeCloseTo(8, 12)
  const expected = [[39, 2, 3], [2, 30, 6], [3, 6, 15]]
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      expect(inertia[i]![j]).toBeCloseTo(expected[i]![j]!, 11)
      expect(inverseInertia[i]![j]).toBe(inverseInertia[j]![i])
      expect(dot(inertia[i]!, inverseInertia[j]!)).toBeCloseTo(i === j ? 1 : 0, 12)
    }
  }
})

it('centers a static pyramid on its volume centroid, not the mean of its vertices', () => {
  const solid = solidHull([[0, 0, 0], [4, 0, 0], [0, 4, 0], [4, 4, 0], [6, 2, 8]], 0)
  expect(solid.volume).toBeCloseTo(128 / 3, 12)
  const expected = [3, 2, 2]
  for (let i = 0; i < 3; i++) {
    expect(solid.center[i]).toBeCloseTo(expected[i]!, 12)
  }
  const zero = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  expect(solid.inertia).toEqual(zero)
  expect(solid.inverseInertia).toEqual(zero)
})

it('keeps only corners and winds every triangle outward even with early face and edge points', () => {
  const { vertices, indices, volume } = solidHull([[0, 0, 3], [1, 2, 0], [0, 0, 0], ...box, box[3]], 6)
  expect(vertices).toHaveLength(8)
  expect(indices).toHaveLength(36)
  expect(volume).toBeCloseTo(48, 11)
  const normal: XYZ = [0, 0, 0]
  for (let i = 0; i < indices.length; i += 3) {
    const a = vertices[indices[i]!]!
    const b = vertices[indices[i + 1]!]!
    const c = vertices[indices[i + 2]!]!
    cross(normal, b, c)
    expect(dot(a, normal)).toBeCloseTo(24, 11)
  }
})

it('preserves mass, first moments and the entire parallel-axis tensor after an off-center split', () => {
  const mass = 20
  const parent = solidHull(tetra, mass)
  const hit: XYZ = [0.25, -0.5, 0.25]
  const shards = splitHull(parent, hit)
  expect(shards).toHaveLength(4)
  const first: XYZ = [0, 0, 0]
  const tensor: XYZ[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  let total = 0
  for (const { points, fraction } of shards) {
    expect(points).toContainEqual(hit)
    const m = mass * fraction
    const { center, inertia, volume } = solidHull(points, m)
    expect(volume).toBeCloseTo(parent.volume * fraction, 11)
    total += m
    add(first, center, m)
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const shift = (i === j ? dot(center, center) : 0) - center[i]! * center[j]!
        tensor[i]![j]! += inertia[i]![j]! + m * shift
      }
    }
  }
  expect(total).toBeCloseTo(mass, 11)
  for (let i = 0; i < 3; i++) {
    expect(first[i]).toBeCloseTo(0, 11)
    for (let j = 0; j < 3; j++) {
      expect(tensor[i]![j]).toBeCloseTo(parent.inertia[i]![j]!, 11)
    }
  }
})

it('clips grazing and far impacts on the same ray without producing slivers', () => {
  const parent = solidHull(box, 48)
  for (const hit of [[1, 0.5, 0], [1 - 1e-14, 0.5, 0], [1e308, 5e307, 0]] as const) {
    const shards = splitHull(parent, hit)
    expect(shards).toHaveLength(12)
    for (const { points, fraction } of shards) {
      expect(points).toContainEqual([expect.closeTo(0.8, 12), expect.closeTo(0.4, 12), 0])
      expect(fraction).toBeGreaterThan(0.016)
      expect(solidHull(points, fraction).volume).toBeCloseTo(48 * fraction, 11)
    }
  }
  const huge = solidHull(box.map(([x, y, z]): XYZ => [x * 1e102, y * 1e102, z * 1e102]), 1)
  for (const shard of splitHull(huge, [0, 0, 0])) {
    expect(shard.fraction).toBeCloseTo(1 / 12, 12)
  }
})

it('rejects non-finite coordinates, non-solid clouds and invalid mass', () => {
  for (const mass of [-1, Infinity, Number.NaN]) {
    expect(() => solidHull(tetra, mass)).toThrow(RangeError)
  }
  expect(() => solidHull([], 1)).toThrow(RangeError)
  expect(() => solidHull(box.slice(0, 4), 1)).toThrow(RangeError)
  expect(() => solidHull([...tetra, [1, Number.NaN, 1]], 1)).toThrow(RangeError)
  const parent = solidHull(tetra, 1)
  expect(() => splitHull(parent, [0, Infinity, 0])).toThrow(RangeError)
})
