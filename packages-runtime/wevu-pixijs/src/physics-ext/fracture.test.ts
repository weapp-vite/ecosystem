import type { PolygonBody2D } from '../studio/surfaces/polygon-body'
import { expect, it } from 'vitest'
import { createPolygonBody2D } from '../studio/surfaces/polygon-body'
import { fracturePolygon2D } from './fracture'

const trapezoid = [[0, 0], [8, 0], [8, 0], [5, 4], [0, 4], [0, 0]] as const

function area(shard: PolygonBody2D) {
  const [a, b, c] = shard.vertices
  return Math.abs((b![0] - a![0]) * (c![1] - a![1]) - (b![1] - a![1]) * (c![0] - a![0])) / 2
}

it('partitions a translated, rotated plate in either winding and inherits its rigid velocity field', () => {
  for (const vertices of [trapezoid, [...trapezoid].reverse()]) {
    const body = createPolygonBody2D(vertices, 13)
    body.move(1e6, -2e6, 0.73)
    body.vx = -3
    body.vy = 4
    body.angularVelocity = 1.5
    const before = body.vertices.map(p => [...p])
    const shards = fracturePolygon2D(body, body.vertices[1]!, 0)
    expect(shards).toHaveLength(4)
    let totalArea = 0
    for (const shard of shards) {
      const size = area(shard)
      expect(size).toBeGreaterThan(0)
      expect(shard.mass).toBeCloseTo(size / 2, 8)
      totalArea += size
      expect(shard.angularVelocity).toBe(1.5)
      expect(shard.vx).toBeCloseTo(-3 - 1.5 * (shard.y - body.y), 10)
      expect(shard.vy).toBeCloseTo(4 + 1.5 * (shard.x - body.x), 10)
      shard.advance(0.1)
    }
    expect(totalArea).toBeCloseTo(26, 8)
    expect(body.vertices).toEqual(before)
    expect([body.vx, body.vy, body.angularVelocity]).toEqual([-3, 4, 1.5])
  }
})

it('adds outward separation without net impulse or torque at an off-center hit', () => {
  const body = createPolygonBody2D(trapezoid, 7)
  body.move(-8, 13, -0.42)
  body.vx = 2
  body.vy = -5
  body.angularVelocity = -3
  const shards = fracturePolygon2D(body, [body.x + 1, body.y], 9)
  let mass = 0
  let px = 0
  let py = 0
  let angular = 0
  let peak = 0
  for (const shard of shards) {
    const rx = shard.x - body.x
    const ry = shard.y - body.y
    const dx = shard.vx - body.vx + body.angularVelocity * ry
    const dy = shard.vy - body.vy - body.angularVelocity * rx
    expect(dx * rx + dy * ry).toBeGreaterThan(0)
    expect(dx * ry - dy * rx).toBeCloseTo(0, 10)
    expect(shard.angularVelocity).toBe(body.angularVelocity)
    peak = Math.max(peak, Math.hypot(dx, dy))
    mass += shard.mass
    px += shard.mass * shard.vx
    py += shard.mass * shard.vy
    angular += shard.inertia * shard.angularVelocity + shard.mass * (rx * shard.vy - ry * shard.vx)
  }
  expect(peak).toBeCloseTo(9, 10)
  expect(mass).toBeCloseTo(body.mass, 10)
  expect(px).toBeCloseTo(body.mass * body.vx, 10)
  expect(py).toBeCloseTo(body.mass * body.vy, 10)
  expect(angular).toBeCloseTo(body.inertia * body.angularVelocity, 10)
})

it('clips boundary and distant hits strictly inside along the impact ray, without sliver shards', () => {
  const body = createPolygonBody2D([[0, 0], [8, 0], [8, 4], [0, 4]], 32)
  for (const hit of [[8, 3], [8 - 1e-14, 3], [1e308, 2.5e307]] as const) {
    const shards = fracturePolygon2D(body, hit, 1)
    const [x, y] = shards[0]!.vertices[0]!
    expect(x).toBeGreaterThan(body.x)
    expect(x).toBeLessThan(8)
    expect(y - body.y).toBeCloseTo((x - body.x) / 4, 10)
    for (const shard of shards) {
      expect(shard.vertices[0]).toEqual([x, y])
      expect(shard.mass).toBeGreaterThan(0.1)
    }
  }
  const centered = fracturePolygon2D(body, [4, 2], 0)
  expect(centered.map(shard => shard.mass)).toEqual([8, 8, 8, 8])
})

it('rejects static, non-finite and non-convex inputs rather than emitting invalid bodies', () => {
  const body = createPolygonBody2D(trapezoid)
  expect(() => fracturePolygon2D(createPolygonBody2D(trapezoid, 0), [1, 1], 1)).toThrow(RangeError)
  for (const speed of [-1, Infinity, Number.NaN]) {
    expect(() => fracturePolygon2D(body, [0, 0], speed)).toThrow(RangeError)
  }
  expect(() => fracturePolygon2D(body, [0, Number.NaN], 1)).toThrow(RangeError)
  expect(() => fracturePolygon2D({ ...body, vx: Infinity }, [0, 0], 1)).toThrow(RangeError)
  expect(() => fracturePolygon2D({ ...body, angularVelocity: Number.NaN }, [0, 0], 1)).toThrow(RangeError)
  const concave = [[0, 0], [8, 0], [3, 1], [5, 4], [0, 4]] as const
  expect(() => fracturePolygon2D({ ...body, vertices: concave }, [0, 0], 1)).toThrow(RangeError)
})
