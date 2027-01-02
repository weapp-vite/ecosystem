import type { XYZ } from '../3d/rotationTypes'
import type { ConvexBody3D } from '../studio/dynamics'
import type { Vector } from '../studio/dynamics/geometry'
import { expect, it } from 'vitest'
import { createConvexHull3D, sweepConvex3D } from '../studio/dynamics'
import { createFollowCamera } from './followCamera'

const wall = createConvexHull3D([
  [0, -2, -2],
  [0, 2, -2],
  [1, -2, -2],
  [1, 2, -2],
  [0, -2, -3],
  [0, 2, -3],
  [1, -2, -3],
  [1, 2, -3],
])

function cast(body: ConvexBody3D, delta: Vector) {
  return sweepConvex3D(body, wall, delta)
}

it('follows the live center and orbits from +Z towards +X with positive pitch looking down', () => {
  const center: XYZ = [4, 1, 3]
  const camera = createFollowCamera(center, cast, { pitch: 0, distance: 4, height: 0.5 })
  const { position, target } = camera
  expect(position).toEqual([4, 1.5, -1])
  center[0] = 7
  center[1] = 2
  center[2] = 5
  camera.orbit(Math.PI / 2, Math.PI / 6)
  camera.zoom(-2)
  camera.update(1 / 60)
  expect(target).toEqual([7, 2.5, 5])
  expect(position[0]).toBeCloseTo(7 - Math.sqrt(3), 10)
  expect(position[1]).toBeCloseTo(3.5, 10)
  expect(position[2]).toBeCloseTo(5, 10)
  expect(camera.distance).toBe(2)
  camera.reset()
  expect(position).toEqual([7, 2.5, 1])
  expect(camera.distance).toBe(4)
})

it('catches a wall edge missed by a point ray and retracts below the zoom minimum without lag', () => {
  const center: XYZ = [-0.15, 0, 0]
  const camera = createFollowCamera(center, cast, { radius: 0.25, pitch: 0 })
  // 球心在棱边外侧 0.15 米，首次接触时与墙前平面的纵向间距为 0.2 米。
  expect(camera.occluded).toBe(true)
  expect(camera.distance).toBeCloseTo(1.8, 5)
  expect(camera.position[2]).toBeCloseTo(-1.8, 5)
  center[0] = 0.5
  center[2] = -1.55
  camera.update(0)
  expect(camera.distance).toBeCloseTo(0.2, 5)
  expect(camera.position[2]).toBeCloseTo(-1.75, 5)
  camera.orbit(Math.PI, 0.2)
  camera.zoom(-1)
  camera.update(1 / 60)
  expect(camera.occluded).toBe(false)
  camera.reset()
  expect(camera.occluded).toBe(true)
  expect(camera.distance).toBeCloseTo(0.2, 5)
})

it('lets the camera move away from a wall tangent to its starting sphere', () => {
  const camera = createFollowCamera([0.5, 0, -1.75], cast, { radius: 0.25, yaw: Math.PI, pitch: 0, distance: 3 })
  expect(camera.occluded).toBe(false)
  expect(camera.position[2]).toBeCloseTo(1.25, 10)
})

it('recovers towards the requested zoom independently of step subdivision and limits a resumed frame', () => {
  const center: XYZ = [0.5, 0, 0]
  const camera = createFollowCamera(center, cast, { pitch: 0, distance: 4 })
  const other = createFollowCamera(center, cast, { pitch: 0, distance: 4 })
  const blocked = camera.distance
  camera.zoom(2)
  other.zoom(2)
  center[0] = 3
  camera.update(1 / 30)
  other.update(1 / 60)
  other.update(1 / 60)
  expect(camera.occluded).toBe(false)
  expect(camera.distance).toBeGreaterThan(blocked)
  expect(camera.distance).toBeCloseTo(other.distance, 10)
  camera.update(30)
  expect(camera.distance).toBeGreaterThan(other.distance)
  expect(camera.distance).toBeLessThan(5.9)
  for (let i = 0; i < 120; i++) {
    camera.update(1 / 60)
  }
  expect(camera.distance).toBeCloseTo(6, 5)
})

it('keeps extreme orbit and zoom inputs away from the vertical poles and the focus', () => {
  const camera = createFollowCamera([3, 0, 0], cast)
  camera.orbit(0, 100)
  camera.zoom(-100)
  camera.update(1 / 60)
  expect(camera.pitch).toBeLessThan(Math.PI / 2)
  expect(camera.position[1]).toBeGreaterThan(camera.target[1])
  expect(camera.distance).toBeGreaterThan(0)
  camera.orbit(0, -200)
  camera.zoom(100)
  for (let i = 0; i < 120; i++) {
    camera.update(1 / 60)
  }
  expect(camera.pitch).toBeGreaterThan(-Math.PI / 2)
  expect(camera.position[1]).toBeLessThan(camera.target[1])
  expect(camera.distance).toBeCloseTo(16, 5)
})

it('rejects invalid geometry, controls and time without poisoning subsequent updates', () => {
  const center: XYZ = [3, 0, 0]
  expect(() => createFollowCamera(center, cast, { radius: 0 })).toThrow(RangeError)
  expect(() => createFollowCamera(center, cast, { distance: -1 })).toThrow(RangeError)
  expect(() => createFollowCamera(center, cast, { height: Infinity })).toThrow(RangeError)
  const camera = createFollowCamera(center, cast, { pitch: 0, distance: 3 })
  expect(() => camera.orbit(1, Number.NaN)).toThrow(RangeError)
  expect(() => camera.zoom(Infinity)).toThrow(RangeError)
  expect(() => camera.update(-1)).toThrow(RangeError)
  expect(() => camera.update(Number.NaN)).toThrow(RangeError)
  camera.update(1 / 60)
  expect(camera.position[0]).toBe(3)
  expect(camera.position[2]).toBe(-3)
})
