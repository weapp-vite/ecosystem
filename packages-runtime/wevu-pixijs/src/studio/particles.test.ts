import { expect, it } from 'vitest'
import { createCloth3D, createFluid3D, createSoftBody3D } from './particles'

type Point = [number, number, number]
const zero: Point = [0, 0, 0]
const dt = 1 / 60

function distance(a: readonly number[], b: readonly number[]) {
  return Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!)
}

it('holds pinned cloth corners under gravity and transfers a local kick across the mesh without stretching it apart', () => {
  const rest: Point[] = Array.from({ length: 9 }, (_, i) => [i % 3, 2, Math.floor(i / 3)])
  const cloth = createCloth3D({ positions: rest, columns: 3, pinned: [0, 2] })
  cloth.impulse([1, -3, 4], 8)
  cloth.impulse([0, 1, 0], 0)
  for (let i = 0; i < 30; i++) {
    cloth.advance(dt)
  }
  expect(cloth.positions[0]).toEqual(rest[0])
  expect(cloth.positions[2]).toEqual(rest[2])
  expect(cloth.velocities[0]).toEqual(zero)
  expect(cloth.positions[6]![1]).toBeLessThan(1.6)
  for (let i = 0; i < 6; i++) {
    expect(distance(cloth.positions[i]!, cloth.positions[i + 3]!)).toBeCloseTo(1, 1)
  }
  expect(distance(cloth.positions[4]!, cloth.positions[8]!)).toBeCloseTo(Math.SQRT2, 1)
})

it('restores each cell volume independently for opposite windings, even without edge springs', () => {
  const body = createSoftBody3D({
    positions: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -2]],
    tetrahedra: [[0, 1, 2, 3], [0, 1, 2, 4]],
    gravity: zero,
    pinned: [0, 1, 2],
    stiffness: 0,
  })
  body.impulse([3, 0, -90])
  body.advance(dt)
  expect(body.positions[3]![0]).toBeGreaterThan(0)
  expect(body.positions[3]![2]).toBeCloseTo(1, 9)
  expect(body.positions[4]![2]).toBeCloseTo(-2, 9)
  expect(body.volume).toBeCloseTo(0.5, 9)
})

it('recovers a nearly collapsed volume without ejecting vertices during projection', () => {
  const body = createSoftBody3D({
    positions: [zero, [1, 0, 0], [0, 1, 0], [0, 0, 1]],
    tetrahedra: [[0, 1, 2, 3]],
    stiffness: 0,
    gravity: zero,
    damping: 0,
    iterations: 12,
  })
  body.impulse([-59.9999, 0, 0], 1)
  body.impulse([0, -59.9999, 0], 2)
  body.impulse([0, 0, -59.9999], 3)
  body.advance(dt)
  expect(body.volume).toBeCloseTo(1 / 6, 6)
  for (const p of body.positions) {
    expect(distance(p, zero)).toBeLessThan(2)
  }
})
it('recovers a deformed tetrahedron after falling on the floor', () => {
  const rest: Point[] = [[0, 1, 0], [1, 1, 0], [0, 1, 1], [0, 2, 0]]
  const body = createSoftBody3D({
    positions: rest,
    tetrahedra: [[0, 1, 2, 3]],
    bounds: { min: [-4, 0, -4], max: [4, 4, 4] },
    damping: 2,
  })
  body.impulse([1, -4, 2], 3)
  for (let i = 0; i < 120; i++) {
    body.advance(dt)
    expect(Math.min(...body.positions.map(p => p[1]))).toBeGreaterThanOrEqual(0)
  }
  expect(body.volume).toBeCloseTo(1 / 6, 3)
  expect(distance(body.positions[1]!, body.positions[3]!)).toBeCloseTo(Math.SQRT2, 2)
})

it('matches all-pairs fluid densities across negative cells, bucket collisions and cell crossings', () => {
  const positions: Point[] = Array.from({ length: 42 }, (_, i) => [i % 7 * 0.6 - 1.9, i % 5 * 0.3 - 0.2, i % 3 * 0.4 - 0.1])
  const fluid = createFluid3D({ positions, smoothingRadius: 1, restDensity: 1.1, stiffness: 200 })
  fluid.impulse([-2, 0, 3])
  for (let n = 0; n < 4; n++) {
    for (const [i, p] of fluid.positions.entries()) {
      const rho = fluid.positions.reduce((sum, q) => sum + Math.max(0, 1 - distance(p, q)) ** 2, 0)
      expect(fluid.densities[i]).toBeCloseTo(rho, 10)
      expect(fluid.pressures[i]).toBeCloseTo(Math.max(0, rho - 1.1) * 200, 8)
    }
    fluid.advance(3 * dt)
  }
})

it('separates coincident particles symmetrically and leaves an out-of-range neighbour untouched', () => {
  const fluid = createFluid3D({ positions: [zero, zero, [0, 0, 1]], smoothingRadius: 1, gravity: zero })
  fluid.advance(dt)
  const [a, b, c] = fluid.positions
  expect(distance(a!, b!)).toBeGreaterThan(0)
  for (let k = 0; k < 3; k++) {
    expect(a![k]! + b![k]!).toBeCloseTo(0)
  }
  expect(c).toEqual([0, 0, 1])
})

it('exchanges velocity by viscosity without creating momentum below the pressure threshold', () => {
  const fluid = createFluid3D({ positions: [zero, [0.5, 0, 0]], smoothingRadius: 1, restDensity: 2, viscosity: 12, gravity: zero, damping: 0 })
  fluid.impulse([0, 1, 0], 0)
  fluid.advance(dt)
  const [a, b] = fluid.velocities
  expect(b![1]).toBeGreaterThan(0)
  expect(a![1] + b![1]).toBeCloseTo(1, 12)
  expect(a![0]).toBe(0)
})

it('bounds catch-up, bounces at the wall, and resets clock, samples and motion in place', () => {
  const seed: Point = [0.99, 0, 0]
  const fluid = createFluid3D({
    positions: [seed],
    gravity: zero,
    bounds: { min: [0, 0, 0], max: [1, 1, 0] },
    restitution: 0.5,
    damping: 0,
    smoothingRadius: 1,
  })
  seed[0] = 0
  const p = fluid.positions[0]!
  const v = fluid.velocities[0]!
  fluid.impulse([3, 0, 1])
  fluid.advance(100)
  expect(p[0]).toBeCloseTo(0.9, 9)
  expect(v).toEqual([-1.5, 0, 0])
  fluid.advance(dt / 2)
  fluid.reset()
  expect(p).toEqual([0.99, 0, 0])
  expect(v).toEqual(zero)
  fluid.impulse([3, 0, 1])
  fluid.advance(dt / 2)
  expect(p[0]).toBe(0.99)
  fluid.advance(dt / 2)
  expect(p[0]).toBe(1)
})

it('replays a fluid burst after reset, including the first pressure field and the travel bound', () => {
  const fluid = createFluid3D({ positions: [zero, [0.2, 0, 0]], smoothingRadius: 1, gravity: zero })
  const firstDensity = fluid.densities[0]!
  const firstPressure = fluid.pressures[0]!
  fluid.impulse([900, 0, 0], 1)
  fluid.advance(dt)
  expect(fluid.positions[1]![0]).toBeCloseTo(0.6)
  expect(fluid.densities[0]).toBeLessThan(firstDensity)
  const moved = fluid.positions.map(p => [...p])
  fluid.reset()
  expect(fluid.densities[0]).toBe(firstDensity)
  expect(fluid.pressures[0]).toBe(firstPressure)
  fluid.impulse([900, 0, 0], 1)
  fluid.advance(dt)
  expect(fluid.positions).toEqual(moved)
})
it('rejects malformed meshes, invalid pins, degenerate cells and invalid kernels before stepping', () => {
  const positions: Point[] = [zero, [0, 1, 0], [1, 1, 0], [1, 0, 0]]
  expect(() => createCloth3D({ positions, columns: 3 })).toThrow(RangeError)
  expect(() => createCloth3D({ positions, columns: 2, pinned: [4] })).toThrow(RangeError)
  expect(() => createSoftBody3D({ positions, tetrahedra: [[0, 1, 2, 3]] })).toThrow(RangeError)
  expect(() => createFluid3D({ positions, smoothingRadius: 0 })).toThrow(RangeError)
})
