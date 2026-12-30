import { expect, it } from 'vitest'
import { createCapsule3D, createCharacterController3D, createConvexHull3D } from '../dynamics'
import { createHeightfield3D, createTriangleMesh3D } from '../surfaces'

it('finds the first of many off-centre revolutions even when both endpoint bounds miss the field', () => {
  const terrain = createHeightfield3D(new Float32Array(22), 11)
  const orb = createCapsule3D(0.5, 0, { position: [8, 2, 0.55] })
  const hit = terrain.sweepMotion(orb, { rotation: { axis: [0, 0, 3], pivot: [5, 2, 0.55], angle: -200 * Math.PI } })!
  expect(hit.time).toBeCloseTo(1 / 1200, 11)
  expect(hit.triangle).toBe(15)
  expect(hit.normal[1]).toBeCloseTo(1)
  expect(orb.position).toEqual([8, 2, 0.55])
  const x = 5 + 3 * Math.cos(Math.PI / 6)
  for (const side of [-1, 1]) {
    const ray = terrain.raycast([x, side, 0.55], [0, -2 * side, 0])!
    expect(ray.triangle).toBe(hit.triangle)
    expect(ray.normal[1]).toBe(side)
  }
})

it('moves the pivot with translation and keeps initial contact and pure translation semantics', () => {
  const mesh = createHeightfield3D([0, 0, 0, 0], 2, 2, { position: [1, 0, -1] })
  const orb = createCapsule3D(0.5, 0, { position: [2, 2.75, 0.25] })
  const rotation = { axis: [0, 0, 1], angle: -2 * Math.PI, pivot: [0, 2.75, 0.25] } as const
  expect(mesh.sweepMotion(orb, { rotation })).toBeNull()
  expect(mesh.sweepMotion(orb, { rotation, delta: [8, -1, 0] })?.time).toBeCloseTo(0.25, 8)
  const delta = [0, -10, 0] as const
  expect(mesh.sweepMotion(orb, { rotation: { ...rotation, angle: 0 }, delta })).toEqual(mesh.sweep(orb, delta))
  orb.position[1] = 0.4
  expect(mesh.sweepMotion(orb, { rotation })).toEqual(mesh.collide(orb))
  orb.position[1] = 50
  expect(() => mesh.sweepMotion(orb, { rotation: { axis: [0, 0, 0], angle: 1 } })).toThrow(RangeError)
})

it('selects the earliest rotating convex tip impact rather than the first indexed triangle', () => {
  const mesh = createTriangleMesh3D([0, 0, -1, 8, 0, -1, 0, 0, 4, 0, 1, -1, 8, 1, -1, 0, 1, 4], [0, 1, 2, 3, 4, 5])
  const blade = createConvexHull3D([[0, 0, 0], [3, 0, 0], [0, 0.2, 0], [0, 0, 0.3]], { position: [0, 2.5, 0] })
  const hit = mesh.sweepMotion(blade, { rotation: { axis: [0, 0, -1], angle: Math.PI } })!
  expect(hit.time).toBeCloseTo(1 / 6, 8)
  expect(hit.triangle).toBe(1)
  expect(hit.normal[1]).toBeCloseTo(1)
})

it('filters tangent floor seams before choosing a blocking wall and retains wall sliding', () => {
  const floor = [-4, 0, -4, 4, 0, -4, -4, 0, 4, 4, 0, 4]
  const wall = [3, 0, -4, 3, 0, 4, 3, 4, -4, 3, 4, 4]
  const mesh = createTriangleMesh3D([...floor, ...wall], [0, 1, 2, 1, 2, 3, 4, 5, 6, 5, 6, 7])
  const actor = createCharacterController3D({ position: [-1, 1, 0], radius: 0.5, halfLength: 0.5 })
  expect(mesh.sweep(actor.body, [100, 0, 2])?.time).toBe(0)
  const hit = actor.move(0.1, [mesh], { x: 1000, z: 20 })!
  expect(hit.time).toBeCloseTo(0.035, 8)
  expect(hit.normal[0]).toBeCloseTo(-1)
  expect(actor.position[0]).toBeCloseTo(2.5, 7)
  expect(actor.position[2]).toBeCloseTo(2, 7)
  expect(actor.grounded).toBe(true)
  actor.move(0.1, [mesh], { x: -10, z: -10 })
  expect(actor.position[0]).toBeCloseTo(1.5, 7)
  expect(actor.position[2]).toBeCloseTo(1, 7)
})

it('does not launch a slightly embedded capsule at the next coplanar seam', () => {
  const terrain = createHeightfield3D(new Float32Array(18), 9)
  const actor = createCharacterController3D({ position: [0.2, 1 - 1e-8, 0.5], radius: 0.5, halfLength: 0.5, groundSnap: 0 })
  actor.move(1, [terrain], { x: 7 })
  expect(actor.position[0]).toBeCloseTo(7.2, 8)
  expect(actor.position[1]).toBeCloseTo(1, 8)
  expect(actor.velocity[1]).toBeCloseTo(0, 8)
  expect(actor.grounded).toBe(true)
})

it('keeps an exposed edge blocking motion parallel to the triangle plane', () => {
  const mesh = createHeightfield3D([0, 0, 0, 0], 2, 2, { position: [2, 0, 0] })
  const orb = createCapsule3D(0.5, 0, { position: [0, 0.3, 1] })
  const hit = mesh.sweep(orb, [4, 0, 0], true)!
  expect(hit.time).toBeCloseTo(0.4, 8)
  expect(hit.normal[0]).toBeCloseTo(-0.8, 7)
  expect(hit.normal[1]).toBeCloseTo(0.6, 7)
})

it('repairs penetration, jumps, lands, and walks across a tessellated incline into a convex barrier', () => {
  const row = [0, 0, 0, 0, 0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]
  const field = createHeightfield3D([...row, ...row], row.length)
  const wall = createConvexHull3D([[11, 0, -2], [11, 0, 3], [11, 12, 0.5], [12, 0, 0.5]])
  const obstacles = [field, wall]
  const actor = createCharacterController3D({ position: [0.5, 0.8, 0.5], radius: 0.5, halfLength: 0.5, gravity: 10, jumpSpeed: 5 })
  expect(actor.move(0, obstacles)?.depth).toBeCloseTo(0.2)
  actor.move(0.1, obstacles, { jump: true, x: 1 })
  expect(actor.position[1]).toBeCloseTo(1.4)
  expect(actor.grounded).toBe(false)
  actor.move(1, obstacles, { x: 1 })
  expect(actor.grounded).toBe(true)
  const hit = actor.move(1, obstacles, { x: 10 })!
  expect(hit.normal[0]).toBeCloseTo(-1 / Math.sqrt(5))
  expect(actor.position[0]).toBeCloseTo(10.5, 7)
  expect(actor.position[1]).toBeCloseTo(3.25 + 0.5 + Math.sqrt(1.25) / 2, 7)
  expect(actor.grounded).toBe(true)
})
