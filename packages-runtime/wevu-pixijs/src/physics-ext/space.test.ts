import type { XYZ } from '../3d/rotationTypes'
import type { SpatialBody3D } from '../physicsSpace'
import { describe, expect, it } from 'vitest'
import { add, cross } from '../3d/rigidMath'
import { createExtendedWorld3D } from '../physicsSpace'

const dt = 1 / 120
const noGravity = { gravity: [0, 0, 0] as const }
function cube(r = 0.5): XYZ[] {
  return Array.from({ length: 8 }, (_, i) => [i & 1 ? r : -r, i & 2 ? r : -r, i & 4 ? r : -r])
}
const plate = { positions: [-3, 0, -3, 3, 0, -3, 3, 0, 3, -3, 0, 3], indices: [0, 2, 1, 0, 3, 2] }
function momentum(bodies: Iterable<SpatialBody3D>) {
  let mass = 0
  let volume = 0
  const linear: XYZ = [0, 0, 0]
  const angular: XYZ = [0, 0, 0]
  const arm: XYZ = [0, 0, 0]
  for (const b of bodies) {
    mass += b.mass
    volume += b.volume
    add(linear, b.velocity, b.mass)
    cross(arm, b.position, b.velocity)
    add(angular, arm, b.mass)
    add(angular, b.angularMomentum, 1)
  }
  return [mass, volume, ...linear, ...angular]
}
describe('spatial physics', () => {
  it('transfers linear and angular impulse along the third dimension and replays the same reset', () => {
    const world = createExtendedWorld3D(noGravity)
    const a = world.addHull({ points: cube(), position: [0, 0, -0.53], velocity: [0, 0, 3], restitution: 1 })
    const b = world.addHull({ points: cube(), position: [0, 0, 0.5], velocity: [0, 0, -3], restitution: 1 })
    world.step()
    expect(world.stats.contacts).toBe(1)
    expect(world.stats.peakImpulse).toBeGreaterThan(0)
    expect(a.velocity[2]).toBeCloseTo(-3)
    expect(Math.hypot(...a.angularVelocity)).toBeCloseTo(0)
    expect(b.velocity[2]).toBeGreaterThan(0)
    expect(a.velocity[2] + b.velocity[2]).toBeCloseTo(0)
    world.reset()
    world.impulse(a, [0, 0, 2], [0.25, 0, -0.53])
    expect(a.angularMomentum[1]).toBeCloseTo(-0.5)
    world.reset()
    expect(a.angularMomentum).toEqual([0, 0, 0])
    expect(a.position).toEqual([0, 0, -0.53])
    world.advance(dt / 2)
    world.reset()
    world.advance(dt / 2)
    expect(world.tick).toBe(0)
  })
  it('rotates a local mesh without stale contact planes and validates shape updates before replacing the index', () => {
    const w = createExtendedWorld3D(noGravity)
    const m = w.addMesh({ ...plate, angularVelocity: [0, 0, 1], restitution: 1 })
    const b = w.addHull({ points: cube(0.2), position: [1.5, 0.205, 0.1], restitution: 1 })
    w.step()
    expect(w.stats.meshContacts).toBeGreaterThan(0)
    expect(b.velocity[1]).toBeGreaterThan(1)
    expect(m.angularVelocity[2]).toBe(1)
    w.reset()
    const v = m.vertices[0]!
    expect(() => w.updateMesh(m, new Float64Array(12))).toThrow()
    expect(v[1]).toBe(0)
    w.updateMesh(
      m,
      plate.positions.map((x, i) => (i % 3 === 1 ? x - 1 : x)),
    )
    w.step()
    expect(w.stats.meshContacts).toBe(0)
    expect(v[1]).toBeLessThan(-0.9)
    w.reset()
    expect(m.vertices[0]).toBe(v)
    expect(v[1]).toBe(0)
    w.step()
    expect(w.stats.meshContacts).toBeGreaterThan(0)
  })
  it('reacts on a positive-mass mesh at an offset and preserves normal momentum', () => {
    const w = createExtendedWorld3D(noGravity)
    const a = w.addHull({ points: cube(0.4), position: [1, 0.41, -0.25], velocity: [0, -3, 0] })
    const b = w.addMesh({ ...plate, inertia: [3, 6, 3], mass: 3 })
    w.step()
    expect(b.velocity[1]).toBeLessThan(0)
    expect(Math.abs(b.angularVelocity[2])).toBeGreaterThan(0.01)
    expect(a.velocity[1] + 3 * b.velocity[1]).toBeCloseTo(-3)
    expect(() => w.addMesh({ ...plate, mass: 1 })).toThrow('inertia')
  })
  it('distributes face-center contact through a tetrahedron even if no corner sphere touches the rigid body', () => {
    const w = createExtendedWorld3D(noGravity)
    const rock = w.addHull({ points: cube(0.12), position: [0, 0, 0.115] })
    const soft = w.addSoftBody({
      positions: [
        [-1, -1, 0],
        [1, -1, 0],
        [0, 1, 0],
        [0, 0, -1],
      ],
      radius: 0.025,
      tetrahedra: [[0, 1, 2, 3]],
      damping: 0,
    })
    soft.impulse([0, 0, 2])
    w.step()
    expect(w.stats.cellContacts).toBeGreaterThan(0)
    expect(rock.velocity[2]).toBeGreaterThan(0.5)
    expect(soft.velocities.reduce((sum, v) => sum + v[2], 0) + rock.velocity[2]).toBeCloseTo(8, 7)
    expect(w.removeSoftBody(soft)).toBe(true)
    w.reset()
    expect(w.softCount).toBe(0)
  })
  it('preserves volume, mass and angular momentum during a rotating asymmetric off-center fracture', () => {
    const w = createExtendedWorld3D({ ...noGravity, fragmentLifetime: dt * 3 })
    const input: XYZ[] = [
      [0, 0, 0],
      [3, 0, 0],
      [0, 2, 0],
      [0, 0, 4],
      [1, 2, 3],
    ]
    const parent = w.addHull({
      points: input,
      mass: 7,
      rotation: [0.5, 0.24, -0.7],
      angularVelocity: [1, 2, -2],
      velocity: [-3, 4, 1],
      position: [2, -3, 1],
    })
    w.step()
    const origin = momentum([parent])
    const shards = w.shatter(parent, [3.2, 0.5, -0.1], 2.6)
    expect(shards.length).toBe(parent.indices.length / 3)
    expect(shards.every(s => s.vertices.length === 4 && s.kind === 'fragment')).toBe(true)
    momentum(shards).forEach((n, i) => expect(n).toBeCloseTo(origin[i]!, 8))
    expect(() => w.shatter(parent)).toThrow()
    w.step()
    expect(w.fragmentCount).toBe(shards.length)
    w.advance(dt * 2)
    expect(w.fragmentCount).toBe(0)
    expect(w.size).toBe(0)
    w.reset()
    expect([...w.bodies()]).toEqual([parent])
    expect(parent.position).toEqual([2, -3, 1])
    expect(parent.angularVelocity).toEqual([1, 2, -2])
    w.shatter(parent)
    expect(w.remove(parent)).toBe(true)
    expect(w.size).toBe(0)
  })
  it('refuses over-budget fracture without a partial split; disposal and stale handles cannot affect another world', () => {
    const w = createExtendedWorld3D({ maxFragments: 4 })
    const body = w.addHull({ points: cube() })
    expect(w.shatter(body)).toHaveLength(0)
    expect(w.stats.blocked).toBe(1)
    expect(w.size).toBe(1)
    const other = createExtendedWorld3D()
    expect(() => other.impulse(body, [0, 1, 0])).toThrow()
    w.dispose()
    expect(w.size).toBe(0)
    expect(() => w.step()).toThrow('disposed')
    expect(() => w.addHull({ points: cube() })).toThrow()
  })
})

it('拒绝包围盒重叠但共面分离的网格，并在两种注册顺序下保留真实穿越接触', () => {
  for (const overlap of [false, true]) {
    for (const otherFirst of [true, false]) {
      const world = createExtendedWorld3D(noGravity)
      const obstacle = {
        positions: [-1, 0, 1.5, 0.5, 0, -1.5, -1, 0, -1.5],
        indices: [0, 1, 2],
        position: [overlap ? 1 : 0, 0, 0] as const,
      }
      if (otherFirst) {
        world.addMesh(obstacle)
      }
      const panel = world.addMesh({
        positions: [0, 0, 0, 2, 0, 0, 0, 0, 2],
        indices: [0, 1, 2],
        position: [0, -dt, 0],
        velocity: [0, 1, 0],
        mass: 1,
        inertia: [1, 1, 1],
      })
      if (!otherFirst) {
        world.addMesh(obstacle)
      }
      world.step()
      expect(world.stats.meshContacts).toBe(overlap ? 1 : 0)
      if (overlap) {
        expect(panel.velocity[1]).toBeLessThan(1)
      }
      else {
        expect(panel.velocity[1]).toBe(1)
        expect(panel.angularVelocity).toEqual([0, 0, 0])
      }
    }
  }
})
it('retains pinned corners when a deforming tetrahedron hits a moving triangle surface', () => {
  const w = createExtendedWorld3D(noGravity)
  const m = w.addMesh({ ...plate, velocity: [0, 0.6, 0] })
  const gel = w.addSoftBody({
    positions: [
      [0, 1, 0],
      [-1, 0.02, 0],
      [1, 0.02, 0],
      [0, 0.02, 1],
    ],
    tetrahedra: [[0, 1, 2, 3]],
    radius: 0.05,
    pinned: [0],
  })
  w.step()
  expect(w.stats.meshContacts).toBeGreaterThan(0)
  expect(w.stats.softContacts).toBeGreaterThan(0)
  expect(gel.positions[0]).toEqual([0, 1, 0])
  expect(gel.velocities[1]![1]).toBeGreaterThan(0)
  w.clear()
  expect(w.softCount).toBe(0)
  expect(w.remove(m)).toBe(false)
})

it('零厚度网格从正反两面靠近时均按接近侧响应，不因注册顺序或求解轮次翻转', () => {
  for (const speed of [-1, 1]) {
    for (const wallFirst of [true, false]) {
      const w = createExtendedWorld3D({ ...noGravity, step: 0.01, iterations: 5 })
      const triangle = { positions: [-1, -0.5, 0, 1, -0.5, 0, 0, 1, 0], indices: [0, 1, 2], restitution: 1 }
      const wall = { ...triangle, position: [0, 0, -speed * 0.01] as const, velocity: [0, 0, speed] as const }
      if (wallFirst) {
        w.addMesh(wall)
      }
      const dynamic = w.addMesh({ ...triangle, mass: 1, inertia: [0.125, 1 / 6, 7 / 24] })
      if (!wallFirst) {
        w.addMesh(wall)
      }
      w.step()
      expect(w.stats.peakImpulse).toBeCloseTo(2)
      expect(dynamic.velocity[2]).toBeCloseTo(2 * speed)
      w.step()
      expect(w.stats.meshContacts).toBe(0)
      expect(dynamic.velocity[2]).toBeCloseTo(2 * speed)
    }
  }
})
