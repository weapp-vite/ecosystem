import type { XYZ } from '../3d/rotationTypes'
import { expect, it } from 'vitest'
import { fragmentSolids } from './rupture'
import { spatialBody, translateBody } from './spatialBody'
import { createWheelCast } from './wheelCast'

const down: XYZ = [0, -1, 0]
const points = [[0, 0, 0], [4, 0, 0], [0, 4, 0], [0, 0, 4]] as const
const owner = spatialBody({ points })
const enabled = () => false

it('casts into a moving mesh in local space and returns the inclined face in world space', () => {
  const cast = createWheelCast()
  const ramp = spatialBody({
    positions: [0, -1, 0, 4, -1, 0, 0, -1, 4, 0, 0, 0, 4, 0, 0, 0, 0, 4],
    indices: [0, 1, 2, 3, 4, 5],
    position: [10, 2, -3],
    rotation: [0, 0, Math.PI / 4],
  })
  const origin: XYZ = [11, 6, -2]
  const hit = cast([ramp], owner, origin, down, 4, enabled)!
  expect(hit.triangle).toBe(1)
  expect(hit.distance).toBeCloseTo(3, 10)
  expect(hit.point[0]).toBe(11)
  expect(hit.point[1]).toBeCloseTo(3, 10)
  expect(hit.point[2]).toBe(-2)
  expect(hit.normal[0]).toBeCloseTo(-Math.SQRT1_2, 10)
  expect(hit.normal[1]).toBeCloseTo(Math.SQRT1_2, 10)
  const tilted: XYZ = [Math.SQRT1_2, -Math.SQRT1_2, 0]
  expect(cast([ramp], owner, [10, 4, -2], tilted, 2, enabled)?.distance).toBeCloseTo(Math.SQRT2, 10)
  expect(cast([ramp], owner, [12, 6, -0.5], down, 8, enabled)).toBeUndefined()
  translateBody(ramp, down, 1)
  expect(cast([ramp], owner, origin, down, 3.5, enabled)).toBeUndefined()
})

it('misses the empty part of a hull box and ignores exits from inside a solid', () => {
  const cast = createWheelCast()
  const hull = spatialBody({ points })
  expect(cast([hull], owner, [3, 5, 3], down, 6, enabled)).toBeUndefined()
  expect(cast([hull], owner, [1, 1, 1], down, 6, enabled)).toBeUndefined()
  const hit = cast([hull], owner, [1, 4, 1], down, 2, enabled)!
  expect(hit.point).toEqual([1, 2, 1])
  for (const component of hit.normal) {
    expect(component).toBeCloseTo(1 / Math.sqrt(3), 10)
  }
})

it('keeps the same support plane after a rotated solid fractures', () => {
  const cast = createWheelCast()
  const hull = spatialBody({ points, position: [7, 3, 2], rotation: [0, Math.PI / 2, 0] })
  const shards = fragmentSolids(hull, hull.position, 0, 4, Infinity)
  for (const items of [[hull], shards]) {
    const hit = cast(items, owner, [7, 6, 2], down, 3, enabled)!
    expect(hit.distance).toBeCloseTo(2, 10)
    expect(hit.normal[0]).toBeCloseTo(1 / Math.sqrt(3), 10)
    expect(hit.normal[1]).toBeCloseTo(1 / Math.sqrt(3), 10)
    expect(hit.normal[2]).toBeCloseTo(-1 / Math.sqrt(3), 10)
  }
})

it('filters the chassis and disabled pair, then preserves the first of equally near bodies', () => {
  const cast = createWheelCast()
  const floor = (y: number) => spatialBody({ positions: [0, y, 0, 4, y, 0, 0, y, 4], indices: [0, 1, 2] })
  const blocked = floor(3)
  const near = floor(1)
  const items = [owner, blocked, floor(0), near, floor(1)]
  const hit = cast(items, owner, [1, 5, 1], down, 6, (a, b) => a === owner && b === blocked)!
  expect(hit.body).toBe(near)
  expect(hit.distance).toBe(4)
})
