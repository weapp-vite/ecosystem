import { expect, it } from 'vitest'
import { collideConvex3D, createCapsule3D, createCharacterController3D, createConvexHull3D, sweepConvex3D, sweepConvexMotion3D } from './dynamics'

type Point = [number, number, number]

function box(x: number, y: number, z: number, position: Point = [0, 0, 0], rotation?: Point) {
  const points: Point[] = []
  for (const u of [-x, x]) {
    for (const v of [-y, y]) {
      points.push([u, v, z], [u, v, -z])
    }
  }
  return createConvexHull3D(points, { position, rotation })
}

it('uses the diagonal face of a point-cloud hull, ignoring duplicate and interior points', () => {
  const tetra = createConvexHull3D([[0, 0, 0], [1, 0, 0], [0, 0, 0], [0.1, 0.1, 0.1], [0, 1, 0], [0, 0, 1]])
  const small = box(0.1, 0.1, 0.1, [0.5, 0.5, 0.5])
  expect(collideConvex3D(small, tetra)).toBeNull()
  const hit = sweepConvex3D(small, tetra, [-1, -1, -1])!
  expect(hit.time).toBeCloseTo(0.2 / 3, 9)
  for (const component of hit.normal) {
    expect(component).toBeCloseTo(1 / Math.sqrt(3), 9)
  }
  small.position.fill(0.4)
  expect(collideConvex3D(tetra, small)?.depth).toBeCloseTo(0.1 / Math.sqrt(3), 9)
  expect(() => createConvexHull3D([[0, 0, 0], [0, 1, 0], [1, 0, 0], [1, 1, 0]])).toThrow(RangeError)
})

it('clips the full motion against thin rotated hulls without using their overlapping bounds', () => {
  const angle: Point = [0, 0, Math.PI / 4]
  const wall = box(4, 0.01, 1, [0, 0, 0], angle)
  const mover = box(2, 0.1, 0.5, [0, 1, 0], angle)
  expect(collideConvex3D(mover, wall)).toBeNull()
  expect(sweepConvex3D(mover, wall, [10, 10, 0])).toBeNull()
  const hit = sweepConvex3D(mover, wall, [0, -100000, 0])!
  expect(hit.time * 100000).toBeCloseTo(1 - 0.11 * Math.SQRT2, 9)
  expect(hit.normal[0]).toBeCloseTo(-Math.SQRT1_2, 9)
  expect(hit.normal[1]).toBeCloseTo(Math.SQRT1_2, 9)
  expect(mover.position).toEqual([0, 1, 0])
})

it('finds separation along skew edges even when every face projection overlaps', () => {
  const rod = box(3, 0.1, 0.1)
  const tilted = box(3, 0.1, 0.1, [0, -0.3, 0.3], [Math.PI / 4, -Math.PI / 4, Math.PI / 2])
  expect(collideConvex3D(rod, tilted)).toBeNull()
  const hit = sweepConvex3D(tilted, rod, [0, 0.4, -0.4])!
  expect(hit.time).toBeCloseTo(0.25, 9)
  expect(hit.normal[1]).toBeCloseTo(-Math.SQRT1_2, 9)
  expect(hit.normal[2]).toBeCloseTo(Math.SQRT1_2, 9)
})

it('separates a contained capsule and keeps a curved vertex contact distinct from a box corner', () => {
  const cube = box(1, 1, 1)
  const cap = createCapsule3D(0.5, 0.7, { position: [0.2, 0, 0] })
  const inside = sweepConvex3D(cap, cube, [20, 0, 0])!
  expect(inside.time).toBe(0)
  expect(inside.depth).toBeCloseTo(1.3)
  expect(inside.normal[0]).toBe(1)
  const corner = createCapsule3D(0.5, 0.7, { position: [1.4, 2, 1.2] })
  expect(collideConvex3D(cube, corner)).toBeNull()
  corner.position[0] = 1.2
  const overlap = collideConvex3D(corner, cube)!
  expect(overlap.depth).toBeCloseTo(0.5 - Math.sqrt(0.17), 9)
  expect(overlap.normal[1]).toBeCloseTo(0.3 / Math.sqrt(0.17), 9)
  expect(collideConvex3D(cube, corner)?.normal[1]).toBeCloseTo(-overlap.normal[1], 9)
})

it('finds first contact on a rounded edge at high speed and rejects a near miss', () => {
  const cube = box(1, 1, 1)
  const cap = createCapsule3D(0.5, 1, { position: [-100000, 2.3, 0] })
  const hit = sweepConvex3D(cap, cube, [200000, 0, 0])!
  expect(hit.time * 200000).toBeCloseTo(100000 - 1.4, 7)
  expect(hit.normal[0]).toBeCloseTo(-0.8, 6)
  expect(hit.normal[1]).toBeCloseTo(0.6, 6)
  cap.position[2] = 1.40001
  expect(sweepConvex3D(cap, cube, [200000, 0, 0])).toBeNull()
  cap.position[2] = 1.4
  expect(sweepConvex3D(cap, cube, [200000, 0, 0])?.time).toBeCloseTo(99999 / 200000, 8)
})

it('handles crossed, parallel and coincident capsule axes, including sphere endpoints', () => {
  const upright = createCapsule3D(0.25, 1)
  const beam = createCapsule3D(0.25, 2, { position: [1.5, 0.75, 4], rotation: [0, 0, Math.PI / 2] })
  expect(sweepConvex3D(beam, upright, [0, 0, -40])?.time).toBeCloseTo(3.5 / 40, 9)
  expect(collideConvex3D(upright, createCapsule3D(0.3, 0.1))?.depth).toBeCloseTo(0.55)
  const sphere = createCapsule3D(0.25, 0, { position: [0, 1.4, 1] })
  expect(sweepConvex3D(sphere, upright, [0, 0, -1])?.time).toBeCloseTo(0.7, 9)
  expect(sweepConvex3D(sphere, upright, [0, 0, -0.7])?.time).toBeCloseTo(1, 9)
  expect(sweepConvex3D(sphere, upright, [0, 0, -0.69999])).toBeNull()
  expect(() => createCapsule3D(-1, 0)).toThrow(RangeError)
})

it('stops a thin rotating blade at its first capsule contact even across many complete turns', () => {
  const blade = box(3, 0.00002, 0.2)
  const cap = createCapsule3D(0.00005, 0.4, { position: [0, 1.75, 0], rotation: [Math.PI / 2, 0, 0] })
  const angle = 26 * Math.PI
  const turn = { rotation: { axis: [0, 0, 3], angle } } as const
  const before = structuredClone([blade, cap, turn])
  expect(collideConvex3D(blade, cap)).toBeNull()
  expect(collideConvex3D(box(3, 0.00002, 0.2, [0, 0, 0], [0, 0, angle]), cap)).toBeNull()
  const hit = sweepConvexMotion3D(blade, cap, turn)!
  const reverse = sweepConvexMotion3D(cap, blade, {}, turn)!
  const theta = Math.acos(0.00007 / 1.75)
  expect(hit.time * angle).toBeCloseTo(theta, 9)
  expect(hit.depth).toBe(0)
  expect(hit.normal[0]).toBeCloseTo(Math.sin(theta), 9)
  expect(hit.normal[1]).toBeCloseTo(-Math.cos(theta), 9)
  expect(reverse.time).toBeCloseTo(hit.time, 11)
  for (let i = 0; i < 3; i++) {
    expect(reverse.normal[i]).toBeCloseTo(-hit.normal[i]!, 9)
  }
  expect([blade, cap, turn]).toEqual(before)
  cap.position[2] = 0.60006
  expect(sweepConvexMotion3D(blade, cap, turn)).toBeNull()
})

it('combines opposite turns around an oblique moving axis with relative translation', () => {
  // 两球在正交半径上出发。半步时轴向距离归零，夹角恰为 30°，弦长等于直径。
  const pivot: Point = [4, 1, 2]
  const axis: Point = [0, 3, 4]
  const r = Math.sin(Math.PI / 12)
  const a = createCapsule3D(r, 0, { position: [5, 1, 2] })
  const b = createCapsule3D(r, 0, { position: [4, 2.1, 1.8] })
  const hit = sweepConvexMotion3D(
    a,
    b,
    { rotation: { axis, pivot, angle: Math.PI / 3 }, delta: [2, 1, 1] },
    { rotation: { axis, pivot, angle: -Math.PI / 3 }, delta: [2, 0.4, 0.2] },
  )!
  expect(hit.time).toBeCloseTo(0.5, 9)
  expect(hit.normal[0]).toBeCloseTo(Math.SQRT1_2, 8)
  expect(hit.normal[1]).toBeCloseTo(-0.8 * Math.SQRT1_2, 8)
  expect(hit.normal[2]).toBeCloseTo(0.6 * Math.SQRT1_2, 8)
})

it('detects the first endpoint contact of capsules orbiting on independent axes', () => {
  // 首次接触前，两胶囊最近端点分别为 (cos θ, sin θ, 0) 和 (0, sin θ, cos θ)。
  const a = createCapsule3D(0.1, 0.25, { position: [1, 0, -0.25], rotation: [Math.PI / 2, 0, 0] })
  const b = createCapsule3D(0.1, 0.35, { position: [-0.35, 0, 1], rotation: [0, 0, Math.PI / 2] })
  const pivot: Point = [0, 0, 0]
  const hit = sweepConvexMotion3D(
    a,
    b,
    { rotation: { axis: [0, 0, 1], pivot, angle: Math.PI } },
    { rotation: { axis: [1, 0, 0], pivot, angle: -Math.PI } },
  )!
  expect(hit.time).toBeCloseTo(Math.acos(0.2 / Math.SQRT2) / Math.PI, 9)
  expect(hit.normal[0]).toBeCloseTo(Math.SQRT1_2, 8)
  expect(hit.normal[1]).toBeCloseTo(0, 8)
  expect(hit.normal[2]).toBeCloseTo(-Math.SQRT1_2, 8)
})

it('clips a rotating hull corner against a hull face and a rotating capsule against a sphere', () => {
  const rod = box(3, 0.1, 0.01)
  const wall = box(10, 10, 0.05, [0, 0, 2.05])
  const hit = sweepConvexMotion3D(rod, wall, { rotation: { axis: [0, 1, 0], angle: -Math.PI } })!
  const theta = Math.asin(2 / Math.hypot(3, 0.01)) - Math.atan2(0.01, 3)
  expect(hit.time).toBeCloseTo(theta / Math.PI, 9)
  expect(hit.normal[2]).toBeCloseTo(-1, 9)
  const cap = createCapsule3D(0.1, 3)
  const sphere = createCapsule3D(0.2, 0, { position: [0, 0, 2] })
  const turn = sweepConvexMotion3D(cap, sphere, { rotation: { axis: [1, 0, 0], angle: Math.PI } })!
  expect(turn.time).toBeCloseTo(Math.acos(0.15) / Math.PI, 9)
})

it('distinguishes an isolated grazing contact from a near miss and preserves initial depth', () => {
  const orb = createCapsule3D(0.1, 0, { position: [1, 0, 0] })
  const target = createCapsule3D(0.1, 0, { position: [0, 1.2, 0] })
  const orbit = { rotation: { axis: [0, 0, 1], angle: 2 * Math.PI, pivot: [0, 0, 0] } } as const
  const hit = sweepConvexMotion3D(orb, target, orbit)!
  expect(hit.time).toBeCloseTo(0.25, 5)
  expect(hit.normal[1]).toBeCloseTo(-1, 8)
  target.position[1] += 0.000001
  expect(sweepConvexMotion3D(orb, target, orbit)).toBeNull()
  target.position[0] = 1.1
  target.position[1] = 0
  expect(sweepConvexMotion3D(orb, target, orbit)).toEqual(collideConvex3D(orb, target))
})

it('keeps endpoint contact, resolves periodic misses, and reports an exhausted nonperiodic sweep', () => {
  const a = createCapsule3D(0.1, 0, { position: [1, 0, 0] })
  const b = createCapsule3D(0.1, 0, { position: [0, 1, 0] })
  const orbit = { axis: [0, 0, 1], pivot: [0, 0, 0], angle: Math.PI / 2 - 2 * Math.asin(0.1) } as const
  expect(sweepConvexMotion3D(a, b, { rotation: orbit })?.time).toBeCloseTo(1, 9)
  b.position[1] = 2.5
  const rotation = { ...orbit, angle: 20000 * Math.PI }
  expect(sweepConvexMotion3D(a, b, { rotation })).toBeNull()
  // 目标缓慢移入轨道；不能把前几千转未命中当成整个区间安全。
  expect(() => sweepConvexMotion3D(a, b, { rotation }, { delta: [0, -2, 0] })).toThrow(/did not converge/)
  expect(() => sweepConvexMotion3D(a, b, { rotation: { ...orbit, angle: Number.MAX_VALUE } })).toThrow(/precision/)
})

it('keeps relative translation exact and rejects invalid axes, angles, pivots and displacement', () => {
  const a = box(0.25, 1, 1)
  const b = box(0.5, 1, 1, [3, 0, 0])
  const motion = { rotation: { axis: [1, 0, 0], angle: 0 }, delta: [2, 1, 0] } as const
  expect(sweepConvexMotion3D(a, b, motion, { delta: [-1, 1, 0] })).toEqual(sweepConvex3D(a, b, [3, 0, 0]))
  expect(() => sweepConvexMotion3D(a, b, { rotation: { axis: [0, 0, 0], angle: 1 } })).toThrow(RangeError)
  expect(() => sweepConvexMotion3D(a, b, { rotation: { axis: [1, 0, 0], angle: Infinity } })).toThrow(RangeError)
  expect(() => sweepConvexMotion3D(a, b, {}, { rotation: { ...motion.rotation, pivot: [0, Number.NaN, 0] } })).toThrow(RangeError)
  expect(() => sweepConvexMotion3D(a, b, motion, { delta: [0, 0, Infinity] })).toThrow(RangeError)
})

const floor = box(30, 1, 30, [0, -1, 0])

it('repairs spawn penetration, jumps only from ground and lands on the original surface', () => {
  const actor = createCharacterController3D({ position: [0, 0.8, 0], radius: 0.4, halfLength: 0.6, gravity: 10, jumpSpeed: 5 })
  expect(actor.move(0, [floor])?.depth).toBeCloseTo(0.2)
  expect(actor.position[1]).toBeCloseTo(1)
  expect(actor.grounded).toBe(true)
  actor.move(0.1, [floor], { jump: true })
  expect(actor.grounded).toBe(false)
  actor.move(0.1, [floor], { jump: true })
  expect(actor.velocity[1]).toBeCloseTo(3)
  actor.move(1, [floor])
  expect(actor.position[1]).toBeCloseTo(1)
  expect(actor.grounded).toBe(true)
})

it('slides along a wall, then stops in a corner without losing tangential motion or tunneling', () => {
  const obstacles = [floor, box(0.01, 5, 10, [3.01, 0, 0]), box(10, 5, 0.01, [0, 0, 4.01])]
  const actor = createCharacterController3D({ position: [0, 1, 0], radius: 0.5, halfLength: 0.5 })
  const hit = actor.move(0.1, obstacles, { x: 1000, z: 20 })!
  expect(hit.time).toBeCloseTo(0.025)
  expect(actor.position[0]).toBeCloseTo(2.5)
  expect(actor.position[2]).toBeCloseTo(2)
  actor.move(0.1, obstacles, { x: 1000, z: 1000 })
  expect(actor.position[0]).toBeCloseTo(2.5)
  expect(actor.position[2]).toBeCloseTo(3.5)
  actor.move(0.1, obstacles, { x: -10, z: -10 })
  expect(actor.position[0]).toBeCloseTo(1.5)
  expect(actor.position[2]).toBeCloseTo(2.5)
  expect(actor.grounded).toBe(true)
})

it('moves from level ground onto a ramp, across its crest and into a thin barrier', () => {
  const ramp = createConvexHull3D([[0, 0, -2], [0, 0, 2], [4, 2, -2], [4, 2, 2], [4, 0, -2], [4, 0, 2]])
  const obstacles = [floor, ramp, box(2, 1, 2, [6, 1, 0]), box(0.02, 2, 2, [7.02, 4, 0])]
  const actor = createCharacterController3D({ position: [-1, 1, 0], radius: 0.5, halfLength: 0.5 })
  for (let step = 0; step < 80; step++) {
    actor.move(1 / 30, obstacles, { x: 3 })
    expect(actor.grounded).toBe(true)
  }
  expect(actor.position[0]).toBeCloseTo(6.5, 6)
  expect(actor.position[1]).toBeCloseTo(3, 6)
})

it('follows a walkable incline both ways and slips instead of climbing beyond the slope limit', () => {
  const ramp = createConvexHull3D([[-4, -2, -2], [-4, -2, 2], [4, -2, 2], [4, -2, -2], [4, 2, 2], [4, 2, -2]])
  const options = { radius: 0.5, halfLength: 0.5, position: [0, 0.5 + Math.sqrt(1.25) / 2, 0] as Point }
  const actor = createCharacterController3D(options)
  actor.move(0.5, [ramp], { x: 2 })
  expect(actor.position[0]).toBeCloseTo(1)
  expect(actor.position[1]).toBeCloseTo(options.position[1] + 0.5)
  expect(actor.groundNormal?.[1]).toBeCloseTo(1 / Math.sqrt(1.25))
  actor.move(0.5, [ramp], { x: -2 })
  expect(actor.position[1]).toBeCloseTo(options.position[1])
  const slipping = createCharacterController3D({ ...options, maxSlope: 0.3 })
  slipping.move(0.1, [ramp], { x: 5 })
  expect(slipping.grounded).toBe(false)
  expect(slipping.position[0]).toBeLessThan(0)
  expect(slipping.position[1]).toBeLessThan(options.position[1])
})
