import type { SphereHit3D } from './collision'
import { expect, it } from 'vitest'
import { resolveSphere3D, sweepSphere3D } from './collision'

it('detects first contact, tangency and a high-speed near miss without overwriting the last hit', () => {
  const hit: SphereHit3D = { normal: [0, 0, 0], time: 0 }
  expect(sweepSphere3D([0, 0, 10], [0, 0, -20], 2, hit)?.time).toBeCloseTo(0.4)
  expect(hit.normal).toEqual([0, 0, 1])
  expect(sweepSphere3D([1, 0, 1e6], [0, 0, -2e6], 1, hit)?.time).toBe(0.5)
  expect(sweepSphere3D([1.00001, 0, 1e6], [0, 0, -2e6], 1, hit)).toBeNull()
  expect(hit.normal).toEqual([1, 0, 0])
  expect(sweepSphere3D([2, 0, 0], [-1, 0, 0], 1, hit)?.time).toBe(1)
  expect(sweepSphere3D([2, 0, 0], [0, 0, 0], 1, hit)).toBeNull()
  expect(sweepSphere3D([0, 0, 0], [0, 0, 0], 1, hit)?.time).toBe(0)
  expect(Math.hypot(...hit.normal)).toBe(1)
  expect(() => sweepSphere3D([1, 0, 0], [0, 0, 0], -1, hit)).toThrow(RangeError)
})

it('conserves elastic momentum, preserves tangent and never pulls separating bodies together', () => {
  const hit: SphereHit3D = { normal: [0, 0, 1], time: 0 }
  const a: [number, number, number] = [1, 2, -3]
  const b: [number, number, number] = [0, 0, 0]
  expect(resolveSphere3D(hit, a, b, 1, 0.5)).toBe(4)
  expect(a).toEqual([1, 2, 1])
  expect(b).toEqual([0, 0, -2])
  expect(resolveSphere3D(hit, a, b, 1, 0.5)).toBe(0)
  a[2] = -4
  b[2] = 0
  resolveSphere3D(hit, a, b, 1, 0, 0.5)
  expect(a[2]).toBe(2)
  expect(b[2]).toBe(0)
})
