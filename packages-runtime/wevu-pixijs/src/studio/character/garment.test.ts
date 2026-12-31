import { expect, it } from 'vitest'
import { createGltfCharacter3D } from '../character'
import { createFullBodyIK3D } from './body'
import { createGarment3D } from './garment'

function body() {
  return createFullBodyIK3D(createGltfCharacter3D({
    asset: { version: '2.0' },
    nodes: [{ children: [1] }, { translation: [0, 2, 0] }],
  }))
}

const sheet = {
  columns: 2,
  positions: [[-1, 2, 0], [1, 2, 0], [-1, 1, 0], [1, 1, 0]],
  gravity: [0, 0, 0],
  damping: 0,
  anchors: [{ particle: 0, node: 1 }, { particle: 1, node: 1 }],
  colliders: [{ from: 0, to: 1, radius: 0.25 }],
} as const

it('transforms local pin offsets with the shoulder and transfers their movement through cloth edges', () => {
  const ik = body()
  const cape = createGarment3D(ik, sheet)
  ik.solve([{ node: 0, target: [0, 0, 1] }, { node: 1, target: [-2, 0, 1] }])
  cape.advance(1 / 60)
  expect(cape.positions[0]![0]).toBeCloseTo(-2)
  expect(cape.positions[0]![1]).toBeCloseTo(-1)
  expect(cape.positions[1]![1]).toBeCloseTo(1)
  expect(cape.positions[2]![2]).toBeGreaterThan(0)
  ik.solve([])
  cape.reset()
  expect(cape.positions).toEqual(sheet.positions)
})

it('stops tunneling and feeds the equal, opposite contact impulse back to the character controller', () => {
  const ik = body()
  let displacement = 0
  const cape = createGarment3D(ik, {
    ...sheet,
    stiffness: 0,
    onReaction(_node, impulse) {
      displacement += impulse[0] / 120
    },
  })
  cape.impulse([120, 0, 0], 2)
  cape.advance(1 / 60)
  expect(cape.positions[2]).toEqual([-0.25, 1, 0])
  expect(cape.velocities[2]).toEqual([0, 0, 0])
  expect(cape.reactions).toEqual([[60, 0, 0], [60, 0, 0]])
  ik.solve([{ node: 0, target: [displacement, 0, 0] }])
  cape.advance(1 / 60)
  expect(cape.positions[0]![0]).toBeCloseTo(0)
  expect(cape.positions[3]![0]).toBeCloseTo(1.25)
  expect(cape.velocities[3]![0]).toBeCloseTo(60)
  expect(cape.reactions[0]![0]).toBeCloseTo(-30)
})

it('pushes a stationary particle off the capsule axis and rejects duplicate or missing attachments', () => {
  const ik = body()
  const cape = createGarment3D(ik, { ...sheet, positions: [[-1, 2, 0], [1, 2, 0], [0, 1, 0], [1, 1, 0]] })
  cape.advance(1 / 60)
  expect(Math.hypot(cape.positions[2]![0], cape.positions[2]![2])).toBeCloseTo(0.25)
  expect(() => createGarment3D(ik, { ...sheet, anchors: [sheet.anchors[0], sheet.anchors[0]] })).toThrow(/duplicate/)
  expect(() => createGarment3D(ik, { ...sheet, colliders: [{ from: 2, radius: 0.1 }] })).toThrow(/bone/)
})
