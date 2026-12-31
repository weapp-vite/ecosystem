import { describe, expect, it } from 'vitest'
import { createCapsule3D, createConvexHull3D } from '../dynamics'
import { collideCylinder3D, createCylinder3D, createHeightfield3D, createTriangleMesh3D, sweepCylinder3D, sweepCylinderMotion3D } from '../simulation'

const axis = [0, 0, 1] as const
const zero = [0, 0, 0] as const

function barrier(x: number) {
  return createTriangleMesh3D([x, -3, -2, x, -3, 2, x, 3, 2, x, 3, -2], [0, 1, 2, 0, 2, 3])
}

describe('finite cylinder continuous collision', () => {
  it('keeps flat caps, round sides and the true rim at high speed', () => {
    const rod = createCylinder3D(1, 2)
    const ball = createCapsule3D(0.5, 0, { position: [1.3, 5, 0] })
    const rim = sweepCylinder3D(rod, ball, [0, 200000, 0])!
    expect(rim.time * 200000).toBeCloseTo(2.6, 7)
    expect(rim.normal[0]).toBeCloseTo(-0.6, 4)
    expect(rim.normal[1]).toBeCloseTo(-0.8, 4)
    expect(rim.depth).toBe(0)
    ball.position[0] = 1.50001
    expect(sweepCylinder3D(rod, ball, [0, 200000, 0])).toBeNull()
    ball.position[0] = 0
    expect(sweepCylinder3D(rod, ball, [0, 2.5, 0])?.time).toBeCloseTo(1, 9)
    expect(sweepCylinder3D(rod, ball, [0, 2.49999, 0])).toBeNull()
    expect(sweepCylinder3D(rod, ball, [0, -5, 0])).toBeNull()
    expect(rod.position).toEqual(zero)
  })

  it('uses relative translation, handles grazes and keeps independently owned hits', () => {
    const a = createCylinder3D(0.5, 0.4)
    const b = createCylinder3D(1, 2, { position: [5, 0, 0] })
    const hit = sweepCylinderMotion3D(a, b, { delta: [1, 7, 0] }, { delta: [-4, 7, 0] })!
    expect(hit.time).toBeCloseTo(0.7, 9)
    b.position[2] = 1.5
    expect(sweepCylinder3D(a, b, [10, 0, 0])?.time).toBeCloseTo(0.5, 5)
    b.position[2] += 0.00001
    expect(sweepCylinder3D(a, b, [10, 0, 0])).toBeNull()
    b.position[0] = 0
    b.position[2] = 0.8
    expect(sweepCylinder3D(a, b, [0, 0, -4])).toEqual(collideCylinder3D(a, b))
    expect(hit.normal[0]).toBeCloseTo(-1, 9)
    expect(hit.time).toBeCloseTo(0.7, 9)
  })

  it('hits an interior angle of a full turn, including a moving second body and reversed order', () => {
    const blade = createCylinder3D(0.2, 2)
    const obstacle = createCylinder3D(0.1, 0.15, { position: [1.5, 0, 0], rotation: [Math.PI / 2, 0, 0] })
    const motion = { delta: [4, 1, 1] as const, rotation: { axis, angle: -Math.PI * 2 } }
    const other = { delta: motion.delta, rotation: { axis, angle: Math.PI * 2 } }
    const hit = sweepCylinderMotion3D(blade, obstacle, motion, other)!
    const reverse = sweepCylinderMotion3D(obstacle, blade, other, motion)!
    expect(hit.time).toBeCloseTo(Math.acos(0.3 / 1.5) / (2 * Math.PI), 6)
    expect(reverse.time).toBeCloseTo(hit.time, 7)
    expect(hit.normal[0]).toBeCloseTo(-reverse.normal[0], 4)
    expect(blade.axis).toEqual([0, 1, 0])
    expect(obstacle.position).toEqual([1.5, 0, 0])
    obstacle.position[0] = 2.2
    expect(sweepCylinderMotion3D(blade, obstacle, motion, other)).toBeNull()
  })

  it('resolves sideways entry when two flat caps share a plane, also under relative motion', () => {
    const a = createCylinder3D(0.3, 0.5, { position: [-3, 0.5, 0.2] })
    const b = createCylinder3D(0.4, 0.5, { position: [1, -0.5, 0] })
    const time = (4 - Math.sqrt(0.7 ** 2 - 0.2 ** 2)) / 6
    const ab = sweepCylinder3D(a, b, [6, 0, 0])!
    expect(ab.time).toBeCloseTo(time, 9)
    expect(ab.normal[2]).toBeCloseTo(0.2 / 0.7, 5)
    expect(sweepCylinder3D(b, a, [-6, 0, 0])?.time).toBeCloseTo(time, 9)
    expect(sweepCylinderMotion3D(a, b, { delta: [1, 2, 0] }, { delta: [-5, 2, 0] })?.time).toBeCloseTo(time, 9)
    b.position[1] -= 0.00001
    expect(sweepCylinder3D(a, b, [6, 0, 0])).toBeNull()
  })

  it('distinguishes a coplanar edge, corner graze and miss on both a box and a split surface', () => {
    const box = createConvexHull3D([-1, 0].flatMap(y => [1, 2].flatMap(x => [-1, 1].map(z => [x, y, z] as const))))
    const flat = createTriangleMesh3D([1, 0, -1, 2, 0, -1, 2, 0, 1, 1, 0, 1], [0, 1, 2, 0, 2, 3])
    for (const z of [0.2, 1.12, 1.21, 1.299, 1.3, 1.301]) {
      const rod = createCylinder3D(0.3, 0.5, { position: [-3, 0.5, z] })
      const delta = [6, 0, 0] as const
      for (const hit of [flat.sweep(rod, delta), sweepCylinder3D(rod, box, delta)]) {
        if (z > 1.3) {
          expect(hit).toBeNull()
        }
        else {
          const dx = Math.sqrt(Math.max(0, 0.3 ** 2 - Math.max(0, z - 1) ** 2))
          expect(hit?.time).toBeCloseTo((4 - dx) / 6, 5)
        }
      }
    }
  })

  it('sweeps an offset pivot through the arc outside the endpoint boxes', () => {
    const drum = createCylinder3D(0.2, 0.4, { position: [0, 2, 0], rotation: [Math.PI / 2, 0, 0] })
    const wall = barrier(1.8)
    const turn = { rotation: { axis, pivot: zero, angle: -Math.PI } }
    expect(wall.collide(drum)).toBeNull()
    const hit = wall.sweepMotion(drum, turn)!
    expect(hit.time).toBeCloseTo(Math.asin(0.8) / Math.PI, 6)
    expect(hit.normal[0]).toBeCloseTo(-1, 5)
    expect(wall.sweepMotion(drum, { rotation: { ...turn.rotation, angle: Math.PI } })).toBeNull()
    expect(drum.position).toEqual([0, 2, 0])
    expect(() => wall.sweepMotion(drum, { rotation: { axis: zero, angle: 1 } })).toThrow(RangeError)
    expect(() => sweepCylinder3D(drum, drum, [0, Number.NaN, 0])).toThrow(RangeError)
  })

  it('does not miss a rotating hull and preserves distinct finite caps', () => {
    const bar = createConvexHull3D([-2, 2].flatMap(y => [-0.1, 0.1].flatMap(x => [-0.1, 0.1].map(z => [x, y, z] as const))))
    const drum = createCylinder3D(0.2, 0.45, { position: [1.5, 0, 0], rotation: [Math.PI / 2, 0, 0] })
    const rotate = { rotation: { axis, angle: Math.PI } }
    expect(sweepCylinderMotion3D(drum, bar, {}, rotate)?.time).toBeCloseTo(Math.acos(0.2) / Math.PI, 6)
    drum.position[2] = 0.56
    expect(sweepCylinderMotion3D(drum, bar, {}, rotate)).toBeNull()
  })

  it('finds the first face through BVH leaves and ignores a coplanar terrain seam in blocking mode', () => {
    const positions: number[] = []
    for (let i = 0; i < 12; i++) {
      positions.push(-3, i, -3, 4, i, -3, -3, i, 4)
    }
    const mesh = createTriangleMesh3D(positions, Array.from({ length: positions.length / 3 }, (_, i) => i))
    const drum = createCylinder3D(0.25, 0.5, { position: [0, 16, 0] })
    const hit = mesh.sweep(drum, [0, -100000, 0], true)!
    expect(hit.triangle).toBe(11)
    expect(hit.time * 100000).toBeCloseTo(4.5, 6)
    expect(hit.normal[1]).toBeCloseTo(1, 5)
    const floor = createHeightfield3D(new Float32Array(12), 4, 1)
    drum.position[0] = drum.position[1] = drum.position[2] = 0.5
    expect(floor.sweep(drum, [2, 0, 0], true)).toBeNull()
    expect(floor.sweep(drum, [0, -1, 0], true)?.time).toBe(0)
    expect(floor.sweep(drum, [0, 1, 0], true)).toBeNull()
  })
})
