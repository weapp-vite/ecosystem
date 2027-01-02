import type { XYZ } from '../3d/rotationTypes'
import { expect, it } from 'vitest'
import { cross, difference } from '../3d/rigidMath'
import { createCapsule3D, createConvexHull3D } from '../studio/dynamics/geometry'
import { createMovingMesh3D } from './movingMesh'

const origin = [0, 0, 0] as const
const identity = [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const
const turn = [[0, 1, 0], [-1, 0, 0], [0, 0, 1]] as const
const position = [12, -7, 3] as const

it('keeps the input face IDs and gaps while reposing a copied mesh around its local origin', () => {
  const positions = new Float32Array(8 * 9)
  const indices = new Uint16Array(8 * 3)
  for (let i = 0; i < 8; i++) {
    const x = 32 - 4 * i
    positions.set([x, 1, 0, x + 2, 1, 0, x, 1, 2], i * 9)
    indices.set([3 * i, 3 * i + 1, 3 * i + 2], i * 3)
  }
  const mesh = createMovingMesh3D(positions, indices)
  positions.fill(0)
  indices.fill(0)
  expect(mesh.vertices[18]).toEqual([8, 1, 0])
  expect(mesh.indices[18]).toBe(18)
  const ball = createCapsule3D(0.5, 0, { position: [10.75, 1.25, 3.5] })
  const hit = mesh.collide(ball, position, turn)!
  expect(hit.triangle).toBe(6)
  expect(hit.depth).toBeCloseTo(0.25, 10)
  expect(hit.point).toEqual([11, 1.25, 3.5])
  expect(hit.normal).toEqual([-1, 0, 0])
  const torque: XYZ = [0, 0, 0]
  difference(torque, hit.point, position)
  cross(torque, torque, hit.normal)
  expect(torque[1]).toBe(-0.5)
  expect(torque[2]).toBe(8.25)
  expect(mesh.collide(ball, [12, -6, 3], turn)).toBeNull()
  expect(mesh.collide(ball, origin, identity)).toBeNull()
  ball.position[0] = 11.25
  expect(mesh.collide(ball, position, turn)!.normal).toEqual([1, 0, 0])
  expect(hit.normal).toEqual([-1, 0, 0])
  expect(ball.position).toEqual([11.25, 1.25, 3.5])
})

it('separates a grazing corner from a miss and returns the actual finite edge on a round hit', () => {
  const mesh = createMovingMesh3D([0, 0, 0, 4, 0, 0, 0, 0, 4], [0, 1, 2])
  const ball = createCapsule3D(0.5, 0, { position: [-0.3, 0.4, 0] })
  const corner = mesh.collide(ball, origin, identity)!
  expect(corner.depth).toBeCloseTo(0, 10)
  expect(corner.point[0]).toBeCloseTo(0, 10)
  expect(corner.point[1]).toBeCloseTo(0, 10)
  expect(corner.normal[0]).toBeCloseTo(-0.6, 10)
  expect(corner.normal[1]).toBeCloseTo(0.8, 10)
  ball.position[2] = -0.01
  expect(mesh.collide(ball, origin, identity)).toBeNull()
  const grazing = createCapsule3D(0.5, 0, { position: [1, 0.5 + 5e-11, 2] })
  expect(mesh.collide(grazing, origin, identity)!.point).toEqual([1, 0, 2])
  const capsule = createCapsule3D(0.5, 1, { position: [1.2, 0.5, 3.2] })
  const edge = mesh.collide(capsule, origin, identity)!
  expect(edge.point[0]).toBeCloseTo(1, 10)
  expect(edge.point[1]).toBeCloseTo(0, 10)
  expect(edge.point[2]).toBeCloseTo(3, 10)
  expect(edge.depth).toBeCloseTo(0.5 - Math.SQRT2 * 0.2, 10)
})

it('transforms the baked hull axes and clips its support to the part overlapping the triangle', () => {
  const mesh = createMovingMesh3D([0, 0, 0, 6, 0, 0, 0, 0, 6], [0, 1, 2])
  const hull = createConvexHull3D([[-1, -0.5, 0], [1, -0.5, 0], [-1, -0.5, 2], [0, 1, 1]], {
    position: [11.625, -3, 5],
    rotation: [0, 0, Math.PI / 2],
  })
  const face = mesh.collide(hull, position, turn)!
  expect(face.depth).toBeCloseTo(0.125, 10)
  expect(face.normal[0]).toBeCloseTo(-1, 10)
  expect(face.point[0]).toBeCloseTo(12, 10)
  expect(face.point[1]).toBeCloseTo(-3 - 2 / 3, 10)
  expect(face.point[2]).toBeCloseTo(5 + 1 / 3, 10)
  hull.position[0] = 11.49
  expect(mesh.collide(hull, position, turn)).toBeNull()
})

it('keeps a single tilted support vertex instead of projecting the hull origin onto the face', () => {
  const mesh = createMovingMesh3D([0, 0, 0, 10, 0, 0, 0, 0, 10], [0, 1, 2])
  const hull = createConvexHull3D([[0, -2, 1], [-1, 1, 0], [1, 1, 0], [0, 1, 2]], {
    position: [2, Math.sqrt(3) - 0.125, 1],
    rotation: [0, 0, Math.PI / 6],
  })
  const hit = mesh.collide(hull, origin, identity)!
  expect(hit.depth).toBeCloseTo(0.125, 10)
  expect(hit.point[0]).toBeCloseTo(3, 10)
  expect(hit.point[1]).toBeCloseTo(0, 10)
  expect(hit.point[2]).toBeCloseTo(2, 10)
})

it('rejects non-finite coordinates, missing vertices and zero-area faces', () => {
  const points = [0, 0, 0, 1, 0, 0, 0, 1, 0]
  expect(() => createMovingMesh3D(points, [0, 1, 3])).toThrow(RangeError)
  expect(() => createMovingMesh3D(points, [0, 1, 1])).toThrow(RangeError)
  expect(() => createMovingMesh3D([...points, 1, 0, Number.NaN], [0, 1, 2])).toThrow(RangeError)
})
