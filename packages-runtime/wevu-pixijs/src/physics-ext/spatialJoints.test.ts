import { expect, it } from 'vitest'
import { spatialBody, translateBody } from './spatialBody'
import { createSpatialJoints } from './spatialJoints'

const dt = 1 / 120
const triangle = { positions: [-1, -1, 0, 1, -1, 0, 0, 2, 0], indices: [0, 1, 2] }
const moving = { ...triangle, mass: 1, inertia: [2, 3, 4] as const }
const link = { type: 'distance', length: 2 } as const

it('breaks on a combined load without absorbing earlier axes and retains one event across substeps', () => {
  const joints = createSpatialJoints()
  const a = spatialBody(triangle)
  const b = spatialBody({ ...moving, position: [1, 2, 3], velocity: [3, 4, 0] })
  const j = joints.add(a, b, { type: 'distance', length: 0, breakImpulse: 5 })
  joints.begin(7)
  joints.solve(dt, 0)
  joints.solve(dt, 1)
  joints.begin(8)
  joints.solve(dt, 0)
  expect(b.velocity).toEqual([3, 4, 0])
  expect(b.position).toEqual([1, 2, 3])
  expect(j.broken).toBe(true)
  expect(j.impulse).toBe(5)
  expect(joints.size).toBe(0)
  expect(joints.disabled(b, a)).toBe(false)
  expect(joints.breaks).toEqual([{ joint: j, tick: 7, impulse: 5, angularImpulse: 0 }])
  joints.clearEvents()
  expect(joints.breaks).toEqual([])
  joints.reset()
  expect(j.broken).toBe(false)
  expect(j.impulse).toBe(0)
  expect(joints.disabled(a, b)).toBe(true)
  joints.begin(1)
  joints.solve(dt, 0)
  expect(joints.breaks[0]?.tick).toBe(1)
  expect(joints.remove(j)).toBe(true)
  joints.reset()
  expect(joints.size).toBe(0)
})

it('uses both masses, sums loads across iterations but not across substeps, and excludes positional drift', () => {
  const joints = createSpatialJoints()
  const a = spatialBody({ ...moving, mass: 3 })
  const b = spatialBody({ ...moving, position: [10, 0, 0], velocity: [4, 0, 0] })
  const j = joints.add(a, b, { ...link, breakImpulse: 5 })
  joints.begin(1)
  joints.solve(dt, 0)
  expect(a.velocity[0]).toBe(1)
  expect(b.velocity[0]).toBe(1)
  expect(b.position[0] - a.position[0]).toBe(2)
  expect(b.vertices[0]![0] - a.vertices[0]![0]).toBe(2)
  expect(j.impulse).toBe(3)
  joints.begin(2)
  b.velocity[0] += 4
  joints.solve(dt, 0)
  expect(j.broken).toBe(false)
  b.velocity[0] += 4
  joints.solve(dt, 1)
  expect(joints.breaks[0]?.impulse).toBe(6)
  expect(b.velocity[0]).toBe(6)
})

it('uses the full inverse tensor for an offset local anchor and reports the moment on the loaded end', () => {
  const joints = createSpatialJoints()
  const a = spatialBody({ ...triangle, rotation: [0, 0, Math.PI / 2] })
  const b = spatialBody({
    points: [[0, 0, 0], [2, 0, 0], [0, 2, 0], [0, 0, 2]],
    position: [2, 0, 0],
    velocity: [4.5, 0, 0],
  })
  const j = joints.add(a, b, { ...link, anchorA: [1, 0, 0], anchorB: [0, 1, 0] })
  joints.begin(1)
  joints.solve(dt, 0)
  // 等边直角四面体的单位质量惯量对角为 0.3、非对角为 0.05。
  expect(j.impulse).toBeCloseTo(1, 10)
  expect(j.angularImpulse).toBeCloseTo(1, 10)
  expect(b.velocity[0]).toBeCloseTo(3.5, 10)
  expect(b.angularVelocity[0]).toBeCloseTo(-0.5, 10)
  expect(b.angularVelocity[1]).toBeCloseTo(-0.5, 10)
  expect(b.angularVelocity[2]).toBeCloseTo(3.5, 10)
})

it('disconnects an overloaded hinge before linear correction but allows reverse-axis twist', () => {
  const joints = createSpatialJoints()
  const a = spatialBody(triangle)
  const b = spatialBody({ ...moving, velocity: [2, 0, 0], angularVelocity: [0, 2, 8] })
  const hinge = { type: 'hinge', axisB: [0, 0, -2] } as const
  const weak = joints.add(a, b, { ...hinge, breakAngularImpulse: 5 })
  joints.begin(1)
  joints.solve(dt, 0)
  expect(joints.breaks).toEqual([{ joint: weak, tick: 1, impulse: 2, angularImpulse: 6 }])
  expect(b.velocity[0]).toBe(2)
  expect(b.angularVelocity).toEqual([0, 2, 8])
  const strong = joints.add(a, b, { ...hinge, breakAngularImpulse: 7 })
  joints.solve(dt, 1)
  expect(strong.angularImpulse).toBe(6)
  expect(b.angularVelocity).toEqual([0, 0, 8])
  expect(b.velocity[0]).toBe(0)
})

it('aligns a tilted hinge and keeps the mesh and local anchor in sync without injecting spin', () => {
  const joints = createSpatialJoints()
  const a = spatialBody({ ...triangle, rotation: [0, 0, Math.PI / 2] })
  const b = spatialBody({ ...moving, rotation: [0.6, 0, 0] })
  joints.add(a, b, { type: 'hinge', anchorA: [2, 0, 0], anchorB: [0, 2, 0] })
  joints.begin(1)
  for (let pass = 0; pass < 32; pass++) {
    joints.solve(dt, pass)
  }
  expect(b.axes[2][2]).toBeCloseTo(1, 7)
  expect(b.vertices[2]![0]).toBeCloseTo(0, 5)
  expect(b.vertices[2]![1]).toBeCloseTo(2, 5)
  expect(b.vertices[2]![2]).toBeCloseTo(0, 5)
  expect(b.angularMomentum).toEqual([0, 0, 0])
})

it('lets a rope go slack, never pushes inward travel, and catches relative motion against a moving mesh', () => {
  const joints = createSpatialJoints()
  const a = spatialBody({ ...triangle, velocity: [1, 0, 0] })
  const b = spatialBody({ ...moving, position: [1, 0, 0], velocity: [3, 0, 0] })
  joints.add(a, b, { type: 'rope', length: 2 })
  joints.begin(1)
  joints.solve(dt, 0)
  expect(b.velocity[0]).toBe(3)
  translateBody(b, [1, 0, 0], 2)
  joints.solve(dt, 1)
  expect(b.velocity[0]).toBe(1)
  expect(b.position[0]).toBe(2)
  b.velocity[0] = -2
  joints.solve(dt, 2)
  expect(b.velocity[0]).toBe(-2)
})

it('applies an implicit spring once per substep and breaks under extension even when initially at rest', () => {
  const joints = createSpatialJoints()
  const a = spatialBody(triangle)
  const b = spatialBody({ ...moving, position: [2, 0, 0] })
  const spring = { type: 'spring', length: 1, stiffness: 120, damping: 3 } as const
  const weak = joints.add(a, b, { ...spring, breakImpulse: 0.9 })
  joints.begin(1)
  joints.solve(dt, 0)
  expect(weak.broken).toBe(true)
  expect(b.velocity[0]).toBe(0)
  joints.add(a, b, spring)
  joints.begin(2)
  for (let pass = 0; pass < 8; pass++) {
    joints.solve(dt, pass)
  }
  expect(b.velocity[0]).toBeCloseTo(-1 / (1 + 4 * dt), 10)
  expect(b.position[0]).toBe(2)
})

it('keeps filters until the last binding and restores only surviving original endpoints', () => {
  const joints = createSpatialJoints()
  const a = spatialBody(triangle)
  const b = spatialBody(moving)
  const c = spatialBody(moving)
  const fragment = spatialBody(moving, b)
  const first = joints.add(a, b, link)
  const second = joints.add(a, b, link)
  const reverse = joints.add(b, a, link)
  const open = joints.add(a, b, { ...link, collideConnected: true })
  joints.remove(first)
  joints.remove(reverse)
  expect(joints.disabled(b, a)).toBe(true)
  joints.remove(second)
  expect(joints.disabled(b, a)).toBe(false)
  const restore = joints.add(b, c, link)
  joints.detach(b, false)
  expect(joints.disabled(b, c)).toBe(false)
  expect(joints.size).toBe(0)
  expect(joints.remove(open)).toBe(true)
  joints.add(a, fragment, link)
  joints.reset()
  expect(joints.size).toBe(1)
  expect(joints.disabled(b, c)).toBe(true)
  expect(joints.disabled(a, fragment)).toBe(false)
  joints.detach(b, false)
  joints.detach(c, true)
  joints.reset()
  expect(joints.remove(restore)).toBe(false)
  expect(joints.size).toBe(0)
})

it('rejects nonphysical constraints atomically', () => {
  const joints = createSpatialJoints()
  const a = spatialBody(triangle)
  const b = spatialBody(moving)
  expect(() => joints.add(a, spatialBody(triangle), link)).toThrow()
  expect(() => joints.add(b, b, link)).toThrow()
  expect(() => joints.add(a, b, { ...link, breakImpulse: 0 })).toThrow()
  expect(() => joints.add(a, b, { ...link, breakAngularImpulse: Infinity })).toThrow()
  expect(() => joints.add(a, b, { type: 'hinge', axisA: [0, 0, 0] })).toThrow()
  expect(() => joints.add(a, b, { type: 'spring', length: 1, stiffness: 1, damping: -1 })).toThrow()
  expect(joints.disabled(a, b)).toBe(false)
  expect(joints.size).toBe(0)
})
