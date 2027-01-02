import type { Polygon } from '../physicsExt'
import { describe, expect, it } from 'vitest'
import { createExtendedWorld } from '../physicsExt'

const brick: Polygon = [
  [1, 1],
  [3, 1],
  [3, 3],
  [1, 3],
]
const floor: Polygon = [
  [-10, 4],
  [10, 4],
  [10, 6],
  [-10, 6],
]
const dt = 1 / 60

describe('extended world', () => {
  it('advances a common clock, resolves convex contacts and resets positions, velocity and carry', () => {
    const world = createExtendedWorld({ step: dt, maxSteps: 3 })
    const moving = world.addPolygon({ vertices: brick, velocity: [0, 60], restitution: 1 })
    const wall = world.addPolygon({ vertices: floor, mass: 0 })
    const drop = world.addFluid({ positions: [[9, 0, 0]], radius: 0.2, smoothingRadius: 3, damping: 0 })
    drop.impulse([0, 60, 0])
    world.advance(dt / 2)
    expect(world.tick).toBe(0)
    world.advance(dt / 2)
    expect(world.stats.contacts).toBe(1)
    expect(moving.vy).toBeCloseTo(-60)
    expect(drop.positions[0]![1]).toBeCloseTo(1)
    world.advance(dt * 4.5)
    expect(world.stats.steps).toBe(3)
    expect(wall.y).toBeCloseTo(5)
    world.reset()
    world.advance(dt / 2)
    expect(world.tick).toBe(0)
    expect(moving.vy).toBe(60)
    expect(moving.vertices).toEqual(brick)
    expect(drop.positions).toEqual([[9, 0, 0]])
  })
  it('carries particle impact into a dynamic body without changing Z or double-counting solver passes', () => {
    const world = createExtendedWorld({ iterations: 6 })
    const polygon = world.addPolygon({ vertices: brick })
    const water = world.addFluid({ positions: [[0.6, 2, 5]], radius: 0.45, damping: 0, smoothingRadius: 2, restitution: 1 })
    water.impulse([4, 0, 0])
    world.step()
    expect(world.stats.particleContacts).toBe(1)
    expect(polygon.vx).toBeCloseTo(4)
    expect(water.velocities[0]![0]).toBeCloseTo(0)
    expect(water.positions[0]![2]).toBe(5)
    expect(world.removeParticles(water)).toBe(true)
    expect(world.removeParticles(water)).toBe(false)
    world.remove(polygon)
    world.reset()
    expect(world.size).toBe(0)
    expect(world.groupCount).toBe(0)
  })
  it('breaks a body once after contact, recycles its shards and restores the same parent handle', () => {
    const world = createExtendedWorld({ fragmentLifetime: dt * 2, iterations: 7 })
    const box = world.addPolygon({ vertices: brick, breakImpulse: 10, separationSpeed: 2, velocity: [0, 60] })
    world.addPolygon({ vertices: floor, mass: 0 })
    world.step()
    expect(world.fractures).toHaveLength(1)
    expect(world.fractures[0]!.original).toBe(box)
    expect(world.fractures[0]!.impulse).toBeGreaterThan(10)
    expect(world.fragmentCount).toBe(4)
    expect(world.size).toBe(5)
    expect(() => world.shatter(box)).toThrow()
    const first = world.fractures[0]!.fragments[0]!
    expect(world.isFragment(first)).toBe(true)
    world.step()
    expect(world.fractures).toHaveLength(0)
    world.step()
    expect(world.fragmentCount).toBe(0)
    expect(world.isFragment(first)).toBe(false)
    world.reset()
    expect(Array.from(world.polygons())).toContain(box)
    expect(box.vertices).toEqual(brick)
    expect(box.vy).toBe(60)
    world.shatter(box)
    expect(world.remove(box)).toBe(true)
    expect(world.fragmentCount).toBe(0)
    world.reset()
    expect(world.size).toBe(1)
  })
  it('refuses a partial split, invalid inputs and changes after disposal without detaching the parent', () => {
    const world = createExtendedWorld({ maxFragments: 3 })
    const body = world.addPolygon({ vertices: brick })
    expect(world.shatter(body)).toEqual([])
    expect(world.stats.blocked).toBe(1)
    expect([...world.polygons()]).toEqual([body])
    expect(() => world.addPolygon({ vertices: floor, mass: 0, velocity: [1, 2] })).toThrow()
    expect(() => world.shatter(body, [1, Number.NaN])).toThrow()
    expect(world.size).toBe(1)
    expect(() => world.advance(-1)).toThrow()
    world.dispose()
    expect(world.size).toBe(0)
    expect(() => world.step()).toThrow('disposed')
    expect(() => world.addPolygon({ vertices: brick })).toThrow('disposed')
  })
  it('a pinned corner and a soft cell preserve their initial geometry across reset', () => {
    const world = createExtendedWorld({ gravity: [0, 5, 0] })
    const flag = world.addCloth({
      positions: [
        [0, 0, 0],
        [2, 0, 0],
        [0, 2, 0],
        [2, 2, 0],
      ],
      columns: 2,
      radius: 0.1,
      pinned: [0],
    })
    const soft = world.addSoftBody({
      positions: [
        [4, 0, 0],
        [5, 0, 0],
        [4, 1, 0],
        [4, 0, 1],
      ],
      tetrahedra: [[0, 1, 2, 3]],
      radius: 0.1,
    })
    flag.impulse([0, 0, 9])
    soft.impulse([2, -1, 1], 2)
    world.step()
    expect(flag.positions[0]).toEqual([0, 0, 0])
    expect(flag.positions[3]![2]).toBeGreaterThan(0)
    expect(soft.positions[2]).not.toEqual([4, 1, 0])
    expect(soft.volume).toBeCloseTo(1 / 6, 3)
    world.reset()
    expect(soft.volume).toBe(soft.restVolume)
    expect(soft.positions[2]).toEqual([4, 1, 0])
    expect(flag.velocities[2]).toEqual([0, 0, 0])
    world.clear()
    expect(world.groupCount).toBe(0)
  })
})

it('counts only nonzero edges for the active fragment budget and allows a later split after expiry', () => {
  const world = createExtendedWorld({ maxFragments: 4, fragmentLifetime: dt })
  const a = world.addPolygon({ vertices: [...brick, brick[0]!] })
  const b = world.addPolygon({ vertices: floor })
  expect(world.shatter(a)).toHaveLength(4)
  expect(world.shatter(b)).toHaveLength(0)
  expect(world.size).toBe(5)
  world.step()
  expect(world.fragmentCount).toBe(0)
  expect(world.shatter(b)).toHaveLength(4)
})
it('projects a fluid impulse into a breakable surface and commits the split at the step boundary', () => {
  const world = createExtendedWorld({ iterations: 4 })
  const panel = world.addPolygon({ vertices: brick, breakImpulse: 1 })
  const group = world.addFluid({ positions: [[0.7, 2, 1]], radius: 0.4, smoothingRadius: 2, damping: 0 })
  group.impulse([6, 0, 0])
  world.step()
  expect(world.fractures[0]?.original).toBe(panel)
  expect(world.fragmentCount).toBe(4)
  expect(world.stats.particleContacts).toBe(1)
  const momentum = Array.from(world.polygons()).reduce((sum, p) => sum + p.mass * p.vx, 0)
  expect(momentum + group.velocities[0]![0]).toBeCloseTo(6)
})

it('restores exact contact after a fractional tangent and preserves the original vertex handles', () => {
  const world = createExtendedWorld({ step: 0.125 })
  const input: [number, number][] = [
    [-3, -1],
    [-0.1, -1],
    [-0.1, 1],
    [-3, 1],
  ]
  const body = world.addPolygon({ vertices: input, restitution: 1 })
  const edge = body.vertices[1]
  input[1]![0] = 100
  const water = world.addFluid({ positions: [[0.125, 0, 2]], damping: 0, radius: 0.1, smoothingRadius: 1 })
  for (let i = 0; i < 3; i++) {
    expect(body.vertices[1]).toBe(edge)
    expect(edge![0]).toBe(-0.1)
    water.impulse([-1, 0, 0])
    world.step()
    expect(world.stats.particleContacts).toBe(1)
    expect(body.vx).toBe(-1)
    expect(water.velocities[0]![0]).toBe(0)
    world.step()
    body.move(1e8, -1, 0.57)
    world.reset()
  }
})
