import { expect, it } from 'vitest'
import { collideConvex2D, sweepConvex2D } from './polygon'
import { createPolygonBody2D, resolvePolygonContact2D } from './polygon-body'

const box = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const
const wall = [[4, -5], [4.01, -5], [4.01, 5], [4, 5]] as const

it('rebounds at a thin wall crossed entirely within a single step', () => {
  const body = createPolygonBody2D(box, 2)
  const fixed = createPolygonBody2D(wall, 0)
  body.vx = 12000
  const hit = sweepConvex2D(body.vertices, fixed.vertices, [body.vx / 60, 0])!
  expect(hit.fraction).toBeCloseTo(3 / 200, 12)
  expect(hit.point).toEqual([4, 0])
  expect(hit.normal[0]).toBe(-1)
  body.advance(hit.fraction / 60)
  expect(resolvePolygonContact2D(body, fixed, hit, 0.5)).toBe(36000)
  body.advance((1 - hit.fraction) / 60)
  expect(body.x).toBeCloseTo(3 - 197 / 2)
  expect(body.angularVelocity).toBe(0)
  expect(fixed.vertices).toEqual(wall)
  expect(fixed.vx).toBe(0)
})

it('clips edge spans at impact in the world frame of two moving bodies, in either winding', () => {
  const other = [[6, 1], [6, 4], [8, 4], [8, 1], [6, 1]] as const
  for (const vertices of [box, [...box].reverse()]) {
    const hit = sweepConvex2D(vertices, other, [8, 3], [-2, 1])!
    expect(hit.fraction).toBe(0.5)
    expect(hit.point).toEqual([5, 2])
    expect(hit.normal[0]).toBe(-1)
    expect(hit.depth).toBe(0)
  }
})

it('finds the last entering axis on an oblique edge and rejects disjoint time windows', () => {
  const slope = [[0, 6], [6, 0], [6, 6]] as const
  const hit = sweepConvex2D(box, slope, [4, 4])!
  expect(hit.fraction).toBeCloseTo(0.5)
  expect(hit.normal[0]).toBeCloseTo(-Math.SQRT1_2)
  expect(hit.normal[1]).toBeCloseTo(-Math.SQRT1_2)
  expect(hit.point[0]).toBeCloseTo(3)
  expect(hit.point[1]).toBeCloseTo(3)
  expect(sweepConvex2D(box, wall, [6, 18])).toBeNull()
  expect(sweepConvex2D(box, wall, [3, 0], [3, 0])).toBeNull()
  expect(sweepConvex2D(box, wall, [3, 0])?.fraction).toBe(1)
})

it('uses the area centroid and polar inertia for a reversed triangle rotating far from the origin', () => {
  const p = 1e7
  const triangle = [[p, 2], [p, 5], [p + 6, 2], [p, 2]] as const
  const body = createPolygonBody2D(triangle, 2)
  expect(body.inertia).toBeCloseTo(5)
  expect(body.x).toBe(p + 2)
  expect(body.y).toBe(3)
  body.angularVelocity = Math.PI
  body.vx = 4
  body.advance(0.5)
  expect(body.vertices[0]![0]).toBeCloseTo(p + 5)
  expect(body.vertices[0]![1]).toBeCloseTo(1)
  expect(triangle[0]).toEqual([p, 2])
})

it('keeps a split edge queryable after rotating its world vertices far from the origin', () => {
  const p = 1e7
  const body = createPolygonBody2D([[p, p], [p + 1, p], [p + 3, p], [p + 3, p + 2], [p, p + 2]])
  body.angularVelocity = 1
  for (let i = 0; i < 8; i++) {
    body.advance(0.11)
    expect(collideConvex2D(body.vertices, body.vertices)?.depth).toBeCloseTo(2, 6)
  }
})

it('conserves linear and angular momentum for an offset impact between moving bodies', () => {
  const a = createPolygonBody2D(box)
  const b = createPolygonBody2D(box)
  b.move(2, 1)
  a.vx = 3
  b.vx = -1
  const hit = collideConvex2D(a.vertices, b.vertices)!
  resolvePolygonContact2D(a, b, hit, 1)
  expect(a.vx + b.vx).toBeCloseTo(2)
  expect(a.angularVelocity).toBeCloseTo(24 / 11)
  expect(b.angularVelocity).toBeCloseTo(24 / 11)
  expect(a.inertia * a.angularVelocity + b.inertia * b.angularVelocity - b.vx).toBeCloseTo(1)
})

it('transfers momentum between unequal masses and splits initial penetration without a second impulse', () => {
  const a = createPolygonBody2D(box)
  const b = createPolygonBody2D(box, 3)
  b.move(1.6, 0)
  a.vx = 4
  const overlap = sweepConvex2D(a.vertices, b.vertices, [3, 0])!
  expect(overlap.fraction).toBe(0)
  expect(overlap.depth).toBeCloseTo(0.4)
  resolvePolygonContact2D(a, b, overlap, 1)
  expect(a.x).toBeCloseTo(-0.3)
  expect(b.x).toBeCloseTo(1.7)
  expect(a.vx).toBeCloseTo(-2)
  expect(b.vx).toBeCloseTo(2)
  expect(resolvePolygonContact2D(a, b, collideConvex2D(a.vertices, b.vertices)!, 1)).toBe(0)
})

it('reacts to spin alone at an off-centre vertex and reverses the contact normal velocity', () => {
  const body = createPolygonBody2D(box)
  const tip = createPolygonBody2D([[1, 0.5], [3, -1], [3, 2]], 0)
  body.angularVelocity = -2
  const hit = collideConvex2D(body.vertices, tip.vertices)!
  expect(hit.point).toEqual([1, 0.5])
  expect(resolvePolygonContact2D(body, tip, hit, 1)).toBeCloseTo(16 / 11)
  expect(body.angularVelocity).toBeCloseTo(-10 / 11)
  expect(body.vx - hit.point[1] * body.angularVelocity).toBeCloseTo(-1)
})

it('limits sliding friction by the normal impulse and stops slip without reversing it', () => {
  const floor = createPolygonBody2D([[-3, 1], [3, 1], [3, 2], [-3, 2]], 0)
  for (const friction of [0.2, 1]) {
    const body = createPolygonBody2D(box)
    body.vx = 4
    body.vy = 2
    const hit = collideConvex2D(body.vertices, floor.vertices)!
    resolvePolygonContact2D(body, floor, hit, 0, friction)
    expect(body.vx).toBeCloseTo(friction === 1 ? 2.4 : 3.6)
    expect(body.vx - body.angularVelocity).toBeCloseTo(friction === 1 ? 0 : 3)
    expect(body.vy).toBeCloseTo(0)
  }
})

it('rejects invalid geometry even on a miss, and invalid motion and material before mutating either body', () => {
  const line = [[9, 3], [9, 4], [9, 3]] as const
  expect(() => sweepConvex2D(box, line, [-1, 0])).toThrow(RangeError)
  expect(() => sweepConvex2D(box, wall, [Number.NaN, 0])).toThrow(RangeError)
  expect(() => createPolygonBody2D(line)).toThrow(RangeError)
  expect(() => createPolygonBody2D(box, -1)).toThrow(RangeError)
  const body = createPolygonBody2D(box)
  const fixed = createPolygonBody2D(box, 0)
  const overlap = collideConvex2D(body.vertices, fixed.vertices)!
  expect(() => body.advance(-1)).toThrow(RangeError)
  expect(() => resolvePolygonContact2D(body, fixed, overlap, 1.1)).toThrow(RangeError)
  expect(() => resolvePolygonContact2D(body, fixed, overlap, 0, -1)).toThrow(RangeError)
  body.vx = Number.NaN
  expect(() => resolvePolygonContact2D(body, fixed, overlap)).toThrow(RangeError)
  expect(body.vertices).toEqual(box)
})
