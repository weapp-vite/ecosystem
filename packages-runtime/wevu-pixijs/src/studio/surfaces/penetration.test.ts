import type { ConvexBody3D } from '../dynamics'
import type { Cylinder3D, Penetration3D } from '../surfaces'
import { expect, it } from 'vitest'
import { collideConvex3D, createCapsule3D, createConvexHull3D } from '../dynamics'
import { collideCylinder3D, createCylinder3D, createTriangleMesh3D, penetration3D } from '../surfaces'

const cube = [
  [-1, -1, -1],
  [-1, 1, -1],
  [1, -1, -1],
  [1, 1, -1],
  [-1, -1, 1],
  [-1, 1, 1],
  [1, -1, 1],
  [1, 1, 1],
] as const

type Body = ConvexBody3D | Cylinder3D

function checkContact(a: Body, b: Body, depth: number): Penetration3D {
  const hit = penetration3D(a, b)!
  const reverse = penetration3D(b, a)!
  expect(hit.time).toBe(0)
  expect(hit.depth).toBeCloseTo(depth, 8)
  expect(reverse.depth).toBeCloseTo(depth, 8)
  expect(Math.hypot(...hit.normal)).toBeCloseTo(1, 10)
  for (let i = 0; i < 3; i++) {
    expect(hit.pointA[i]! + hit.depth * hit.normal[i]!).toBeCloseTo(hit.pointB[i]!, 8)
    expect(reverse.pointA[i]! + reverse.depth * reverse.normal[i]!).toBeCloseTo(reverse.pointB[i]!, 8)
    a.position[i] = a.position[i]! + (hit.depth + 1e-6) * hit.normal[i]!
  }
  expect(penetration3D(a, b)).toBeNull()
  for (let i = 0; i < 3; i++) {
    a.position[i] = a.position[i]! - (hit.depth + 1e-6) * hit.normal[i]!
  }
  return hit
}

it('expands an origin edge into a polytope and reconstructs witnesses on the supporting faces', () => {
  const a = createConvexHull3D(cube, { position: [4, 3, 2] })
  const b = createConvexHull3D(cube, { position: [4.25, 3, 2] })
  const hit = checkContact(a, b, 1.75)
  expect(hit.normal[0]).toBe(-1)
  expect(hit.pointA[0]).toBe(5)
  expect(hit.pointB[0]).toBe(3.25)
  expect(penetration3D(b, a)?.normal[0]).toBe(1)
  b.position[0] = 6
  checkContact(a, b, 0)
  b.position[0] -= 1e-7
  checkContact(a, b, 1e-7)
})

it('handles coincident cores, intersecting and parallel segments without treating them as separated', () => {
  checkContact(createConvexHull3D(cube), createConvexHull3D(cube), 2)
  checkContact(createCapsule3D(0.2, 0), createCapsule3D(0.35, 0), 0.55)
  const rod = createCapsule3D(0.35, 1)
  checkContact(rod, createCapsule3D(0.15, 2), 0.5)
  const hit = checkContact(rod, createCapsule3D(0.15, 1, { rotation: [0, 0, Math.PI / 2] }), 0.5)
  expect(Math.abs(hit.normal[2])).toBeCloseTo(1)
  checkContact(createCylinder3D(0.4, 2), createCylinder3D(0.3, 1), 0.7)
})

it('resolves a circular side against a sharp hull edge, not the box projection or a sampled prism', () => {
  const a = createCylinder3D(1, 1, { position: [1.3, 0.2, 1.4] })
  const b = createConvexHull3D(cube)
  const hit = checkContact(a, b, 0.5)
  expect(hit.normal[0]).toBeCloseTo(0.6, 4)
  expect(hit.normal[2]).toBeCloseTo(0.8, 4)
  expect(hit.pointB[0]).toBeCloseTo(1, 8)
  expect(hit.pointB[2]).toBeCloseTo(1, 8)
  expect(Math.hypot(hit.pointA[0] - 1.3, hit.pointA[2] - 1.4)).toBeCloseTo(1, 8)
  expect(collideCylinder3D(a, b)?.depth).toBeCloseTo(0.5, 8)
  a.position[0] = 1.6
  a.position[2] = 1.8
  checkContact(a, b, 0)
  a.position[2] += 1e-6
  expect(penetration3D(a, b)).toBeNull()
})

it('reconstructs the cap rim and opposing sphere point with the correct sign and radius', () => {
  const cylinder = createCylinder3D(1, 2)
  const ball = createCapsule3D(0.75, 0, { position: [1.3, 2.4, 0] })
  const hit = checkContact(ball, cylinder, 0.25)
  expect(hit.normal[0]).toBeCloseTo(0.6, 7)
  expect(hit.normal[1]).toBeCloseTo(0.8, 7)
  expect(hit.pointB[0]).toBeCloseTo(1, 8)
  expect(hit.pointB[1]).toBeCloseTo(2, 8)
  expect(hit.pointA[0]).toBeCloseTo(0.85, 7)
  expect(hit.pointA[1]).toBeCloseTo(1.8, 7)
})

it('matches independent SAT on oblique faces, rounded edges and full containment', () => {
  const box = createConvexHull3D(cube, { rotation: [0.56, -0.24, 0.68] })
  for (const a of [
    createCapsule3D(0.18, 0, { position: [0.1, 0.3, 0.1] }),
    createCapsule3D(0.43, 0.25, { position: [1.1, 0.5, -0.4], rotation: [0.32, 0.5, -0.1] }),
    createConvexHull3D(cube, { position: [1.7, -0.3, 0.4], rotation: [0.42, 0.21, 0.1] }),
  ]) {
    const sat = collideConvex3D(a, box)!
    const hit = checkContact(a, box, sat.depth)
    for (let i = 0; i < 3; i++) {
      expect(hit.normal[i]).toBeCloseTo(sat.normal[i]!, 6)
    }
  }
})

it('keeps the common normal perpendicular even for nearly parallel rotated cylinders', () => {
  const a = createCylinder3D(1, 3, { rotation: [0.7, 0.5, 0.9] })
  const b = createCylinder3D(1, 3, { rotation: [0.7 + 1e-12, 0.5, 0.9] })
  const { normal } = checkContact(a, b, 2)
  for (const body of [a, b]) {
    const [x, y, z] = body.axis
    expect(x * normal[0] + y * normal[1] + z * normal[2]).toBeCloseTo(0, 10)
  }
})

it('resolves near-parallel deep side intersections and reconstructs the tilted rim', () => {
  const cylinder = createCylinder3D(1, 3)
  checkContact(cylinder, createCylinder3D(1, 3, { rotation: [0.001, 0, 0] }), 2)
  checkContact(cylinder, createCapsule3D(0.4, 1, { rotation: [0.00001, 0, 0] }), 1.4)
  const angle = 1e-4
  const tilted = createCylinder3D(1, 3, { position: [0, 0.35, 0.001], rotation: [angle, 0, 0] })
  // 两轴公垂足落在圆柱外；最短分离发生在倾斜圆柱的底边与直立圆柱的侧面之间。
  const rim = checkContact(cylinder, tilted, 1 + Math.cos(angle) + 3 * Math.sin(angle) - 0.001)
  expect(rim.normal[2]).toBeCloseTo(-1, 8)
  expect(rim.pointB[1]).toBeCloseTo(0.35 - 3 * Math.cos(angle) + Math.sin(angle), 8)
  const drum = createCylinder3D(1, 1)
  const other = createCylinder3D(1, 1, { position: [0, 0, 0.001], rotation: [angle, 0, 0] })
  checkContact(drum, other, 1 + Math.cos(angle) + Math.sin(angle) - 0.001)
})

it('preserves thin mesh contacts from either side', () => {
  const cylinder = createCylinder3D(1, 3)
  const triangle = createTriangleMesh3D([-3, 0, -3, 3, 0, -3, 0, 0, 3], [0, 1, 2])
  for (const sign of [-1, 1]) {
    cylinder.position[1] = sign * 2.9
    const hit = triangle.collide(cylinder)!
    expect(hit.depth).toBeCloseTo(0.1, 8)
    expect(hit.normal[1]).toBeCloseTo(sign, 8)
  }
})
