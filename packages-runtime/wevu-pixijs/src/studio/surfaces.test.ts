import type { WheelInput3D } from './surfaces'
import { expect, it } from 'vitest'
import { createCapsule3D, createConvexHull3D } from './dynamics'
import { collideConvex2D, collideCylinder3D, createCylinder3D, createHeightfield3D, createRaycastWheel3D, createTriangleMesh3D } from './surfaces'

it('separates a contained polygon to the nearest face with a contact on both boundaries', () => {
  const outer = [[0, 0], [0, 8], [9, 8], [9, 0], [0, 0]] as const
  const inner = [[1, 4], [2, 3], [3, 4], [2, 5]] as const
  const hit = collideConvex2D(inner, outer)!
  expect(hit.depth).toBe(3)
  expect(hit.mtv[0]).toBe(-3)
  expect(hit.point).toEqual([0, 4])
  const shifted = inner.map(([x, y]) => [x + hit.mtv[0], y + hit.mtv[1]] as const)
  expect(collideConvex2D(outer, shifted)?.depth).toBe(0)
  expect(collideConvex2D(outer, shifted.map(([x, y]) => [x - 0.01, y]))).toBeNull()
})

it('uses oblique separating axes, accepts a split edge and rejects concave and collinear vertices', () => {
  const lower = [[0, 0], [1, 0], [3, 0], [0, 3]] as const
  expect(collideConvex2D(lower, [[3, 3], [3, 0.1], [0.1, 3]])).toBeNull()
  const hit = collideConvex2D(lower, [[3, 3], [3, -0.5], [-0.5, 3]])!
  expect(hit.depth).toBeCloseTo(0.5 * Math.SQRT1_2)
  expect(hit.mtv[0]).toBeCloseTo(-0.25)
  expect(hit.mtv[1]).toBeCloseTo(-0.25)
  expect(() => collideConvex2D(lower, [[0, 0], [2, 0], [1, 1], [2, 2], [0, 2]])).toThrow(RangeError)
  expect(() => collideConvex2D(lower, [[0, 1], [1, 1], [2, 1]])).toThrow(RangeError)
})

it('resolves finite flat caps and the circular rim without capsule or polygon approximations', () => {
  const cylinder = createCylinder3D(1, 2)
  const sphere = createCapsule3D(0.5, 0, { position: [1.3, 2.401, 0] })
  expect(collideCylinder3D(cylinder, sphere)).toBeNull()
  sphere.position[1] = 2.4
  expect(collideCylinder3D(cylinder, sphere)?.depth).toBeCloseTo(0, 7)
  sphere.position[0] = 0
  expect(collideCylinder3D(cylinder, sphere)?.depth).toBeCloseTo(0.1, 8)
  const other = createCylinder3D(1, 0.5, { position: [1.999 * Math.cos(0.07), 1.7, 1.999 * Math.sin(0.07)] })
  expect(collideCylinder3D(cylinder, other)?.depth).toBeCloseTo(0.001, 8)
  other.position[1] = 2.501
  expect(collideCylinder3D(cylinder, other)).toBeNull()
  const cross = createCylinder3D(0.25, 2, { position: [0, 1, 1.25], rotation: [0, 0, Math.PI / 2] })
  expect(collideCylinder3D(cylinder, cross)?.depth).toBeCloseTo(0, 8)
})

it('casts non-unit rays against tilted caps, curved sides, tangencies and inside exits', () => {
  const rod = createCylinder3D(1, 2, { rotation: [0, 0, Math.PI / 2], position: [1, 0, 0] })
  expect(rod.raycast([5, 0, 0], [-4, 0, 0])?.distance).toBeCloseTo(2)
  expect(rod.raycast([1, 0, 1], [1, 0, 0])?.distance).toBe(0)
  expect(rod.raycast([1, 0, 0], [0, 0, -2])?.normal[2]).toBeCloseTo(-1)
  expect(rod.raycast([0, 1, -4], [0, 0, 1])?.distance).toBeCloseTo(4)
  expect(rod.raycast([3.1, 0, -4], [0, 0, 1])).toBeNull()
  expect(rod.raycast([1, 0, -4], [0, 0, 1], 2.99)).toBeNull()
})

it('returns the nearest indexed triangle, clips at the cutoff and keeps the original mesh immutable', () => {
  const xyz = new Float32Array(12 * 9)
  const indices = new Uint16Array(12 * 3)
  for (let i = 0; i < 12; i++) {
    const y = i * 2
    xyz.set([0, y, 0, 4, y, 0, 0, y, 4], 9 * i)
    indices.set([3 * i, 3 * i + 1, 3 * i + 2], 3 * i)
  }
  const mesh = createTriangleMesh3D(xyz, indices, { position: [-2, 0, -2] })
  xyz.fill(0)
  indices.fill(0)
  const hit = mesh.raycast([0, 13, 0], [0, -6, 0], 1)!
  expect(hit.triangle).toBe(6)
  expect(hit.point).toEqual([0, 12, 0])
  expect(hit.normal[1]).toBe(1)
  expect(mesh.raycast([1, 13, 1], [0, -1, 0])).toBeNull()
  expect(mesh.raycast([0, 13, 0], [0, 1, 0], 0.99, hit)).toBeNull()
  expect(hit.triangle).toBe(6)
  expect(mesh.raycast([0, 13, 0], [0, 1, 0], 1, hit)).toBe(hit)
  expect(hit.normal[1]).toBe(-1)
  expect(hit.triangle).toBe(7)
  expect(() => mesh.raycast([0, 0, 0], [0, 0, 0])).toThrow(RangeError)
  expect(() => createTriangleMesh3D(xyz, [0, 1, 100])).toThrow(RangeError)
  expect(() => createTriangleMesh3D(xyz, [0, 1, 2])).toThrow(RangeError)
})

it('collides against triangle interiors, edges and a swept thin face instead of filling empty bounds', () => {
  const mesh = createTriangleMesh3D([0, 0, 0, 4, 0, 0, 0, 0, 4], [0, 1, 2])
  const mover = createCapsule3D(0.5, 0.5, { position: [2.4, 0.5, 2.4] })
  expect(mesh.collide(mover)).toBeNull()
  mover.position[0] = 2
  const edge = mesh.collide(mover)!
  expect(edge.depth).toBeCloseTo(0.5 - 0.4 * Math.SQRT1_2)
  expect(edge.normal[2]).toBeCloseTo(Math.SQRT1_2)
  const tetra = createConvexHull3D([[1, 10, 1], [1, 11, 1], [2, 11, 1], [1, 11, 2]])
  expect(mesh.sweep(tetra, [0, -100, 0])?.time).toBeCloseTo(0.1)
  const cylinder = createCylinder3D(0.2, 1, { position: [1, 0.8, 1] })
  expect(mesh.collide(cylinder)?.depth).toBeCloseTo(0.2, 8)
  cylinder.position[0] = 3.3
  expect(mesh.collide(cylinder)).toBeNull()
})

it('samples a non-planar height cell by its triangle split and resolves an oblique impact on a slope', () => {
  const terrain = createHeightfield3D([0, 0, 0, 2], 2, 2)
  expect(terrain.raycast([0.5, 4, 0.5], [0, -1, 0])?.point[1]).toBeCloseTo(0)
  const slope = terrain.raycast([1.5, 4, 1.5], [0, -1, 0])!
  expect(slope.point[1]).toBeCloseTo(1)
  expect(slope.normal[0]).toBeCloseTo(-1 / Math.sqrt(3))
  const ball = createCapsule3D(0.2, 0, { position: [1.5, 1.15, 1.5] })
  expect(terrain.collide(ball)?.depth).toBeCloseTo(0.2 - 0.15 / Math.sqrt(3))
  expect(() => createHeightfield3D([0, 1, 2], 2)).toThrow(RangeError)
})

const options = { mass: 20, radius: 0.5, restLength: 0.6, stiffness: 1000, damping: 100, friction: 0.8, inertia: 0.5 }
const road = createHeightfield3D([0, 0, 0, 0], 2, 4)

it('limits combined traction to the available tire load, and keeps a spinning wheel free in air', () => {
  const wheel = createRaycastWheel3D(options)
  const input: WheelInput3D = { mount: [1, 0.9, 1], velocity: [0, -1, 3], forward: [1, 0, 0], driveTorque: 400 }
  const force = wheel.step(0.02, road, input)
  expect(wheel.compression).toBeCloseTo(0.2)
  expect(force[1]).toBeCloseTo(300)
  expect(force[0]).toBeGreaterThan(0)
  expect(force[2]).toBeLessThan(0)
  expect(Math.hypot(force[0], force[2])).toBeCloseTo(240)
  const omega = wheel.angularVelocity
  expect(omega).toBeCloseTo((400 - force[0] * 0.5) * 0.02 / 0.5)
  input.mount = [1, 1.2, 1]
  expect(wheel.step(0.02, road, input)).toEqual([0, 0, 0])
  expect(wheel.contact).toBeNull()
  expect(wheel.angularVelocity).toBeCloseTo(omega + 16)
  expect(wheel.center[1]).toBeCloseTo(0.6)
})

it('brakes a rolling tire without reversing it and transfers no drive on frictionless slopes', () => {
  const wheel = createRaycastWheel3D({ ...options, angularVelocity: 8 })
  const input: WheelInput3D = { mount: [1, 0.9, 1], velocity: [4, 0, 0], forward: [1, 0, 0] }
  expect(wheel.step(0.02, road, input)[0]).toBeCloseTo(0)
  input.brakeTorque = 2000
  expect(wheel.step(0.02, road, input)[0]).toBeCloseTo(-160)
  expect(wheel.angularVelocity).toBe(0)
  const locked = createRaycastWheel3D({ ...options, friction: 100 })
  expect(locked.step(0.02, road, input)[0]).toBeCloseTo(-4 * options.mass / 0.02)
  expect(locked.angularVelocity).toBe(0)
  const ice = createRaycastWheel3D({ ...options, friction: 0 })
  const slope = createHeightfield3D([0, 1, 0, 1], 2, 4)
  const force = ice.step(0.02, slope, { ...input, driveTorque: 1000, brakeTorque: 0 })
  expect(force[0] / force[1]).toBeCloseTo(-0.25)
  expect(ice.angularVelocity).toBeCloseTo(40)
})

it('does not treat a grazing side or the exit from a closed cylinder as a spring support', () => {
  const wheel = createRaycastWheel3D(options)
  const drum = createCylinder3D(0.5, 2, { rotation: [Math.PI / 2, 0, 0] })
  const input: WheelInput3D = { mount: [0.5, 0.8, 0], forward: [1, 0, 0], velocity: [0, 0, 0] }
  expect(wheel.step(0.02, drum, input)).toEqual([0, 0, 0])
  expect(wheel.contact).toBeNull()
  input.mount = [0, 0.1, 0]
  expect(wheel.step(0.02, drum, input)).toEqual([0, 0, 0])
  expect(wheel.contact).toBeNull()
})
