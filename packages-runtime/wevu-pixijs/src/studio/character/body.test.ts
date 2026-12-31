import { expect, it } from 'vitest'
import { createGltfCharacter3D } from '../character'
import { createFullBodyIK3D, createRetarget3D } from './body'

function rig(nodes: object[], root = 0) {
  return createGltfCharacter3D({ asset: { version: '2.0' }, nodes }, { root })
}

function point(node: { worldMatrix: Float32Array }) {
  return [...node.worldMatrix.subarray(12, 15)]
}

it('solves independent 3D branches around a translated root without corrupting the sampled pose', () => {
  const source = rig([
    { translation: [1, 0, 0], children: [1] },
    { translation: [1, 0, 0] },
    { children: [0, 3] },
    { translation: [-1, 0, 0], children: [4] },
    { translation: [-1, 0, 0] },
  ], 2)
  const ik = createFullBodyIK3D(source)
  const goals = [
    { node: 1, target: [2, 3, 3] },
    { node: 4, target: [0, 2, 4] },
    { node: 2, target: [1, 2, 3] },
  ] as const
  const pose = ik.solve(goals)
  for (const { node, target } of goals) {
    const actual = point(pose[node]!)
    for (let i = 0; i < 3; i++) {
      expect(actual[i]).toBeCloseTo(target[i]!, 4)
    }
  }
  expect(point(source.nodes[1]!)).toEqual([2, 0, 0])
  expect(point(ik.solve([])[4]!)).toEqual([-2, 0, 0])
  expect(ik.solve(goals)[1]!.worldMatrix).toBe(pose[1]!.worldMatrix)
})

it('keeps both feet planted as the spine and both arms reach under a moving scene parent', () => {
  const source = rig([
    { children: [1] },
    { children: [2, 7, 8] },
    { translation: [0, 1, 0], children: [3, 5] },
    { translation: [-1, 0, 0], children: [4] },
    { translation: [-1, 0, 0] },
    { translation: [1, 0, 0], children: [6] },
    { translation: [1, 0, 0] },
    { translation: [-1, -2, 0] },
    { translation: [1, -2, 0] },
  ], 1)
  const ik = createFullBodyIK3D(source, { limits: { 1: 0 } })
  source.nodes[0]!.translation[0] = 3
  const goals = [
    { node: 4, target: [3, -1, 0] },
    { node: 6, target: [3, 3, 0] },
    { node: 7, target: [2, -2, 0] },
    { node: 8, target: [4, -2, 0] },
  ] as const
  const pose = ik.solve(goals)
  for (const { node, target } of goals) {
    const actual = point(pose[node]!)
    expect(Math.hypot(...actual.map((x, i) => x - target[i]!))).toBeLessThan(0.0001)
  }
})

it('balances incompatible goals at a shared joint and clamps against the local bind orientation', () => {
  const source = rig([{ children: [1, 2] }, { translation: [2, 0, 0] }, { translation: [-2, 0, 0] }])
  const goals = [{ node: 1, target: [0, 2, 0], weight: 3 }, { node: 2, target: [-2, 0, 0] }] as const
  const pose = createFullBodyIK3D(source).solve(goals)
  const [x, y] = point(pose[1]!)
  expect(x).toBeCloseTo(2 / Math.sqrt(10))
  expect(y).toBeCloseTo(6 / Math.sqrt(10))
  expect(point(pose[2]!)[1]).toBeCloseTo(-y!)
  const limited = createFullBodyIK3D(source, { limits: { 0: Math.PI / 6 } })
  expect(point(limited.solve(goals)[1]!)[1]).toBeCloseTo(1)
})

it('bends an initially straight chain inward and keeps bone lengths for unreachable and opposite goals', () => {
  const source = rig([{ children: [1] }, { translation: [1, 0, 0], children: [2] }, { translation: [1, 0, 0] }])
  const ik = createFullBodyIK3D(source)
  const pose = ik.solve([{ node: 2, target: [1, 0, 0] }])
  expect(point(pose[2]!)[0]).toBeCloseTo(1, 3)
  expect(Math.hypot(...point(pose[1]!))).toBeCloseTo(1)
  const near = ik.solve([{ node: 2, target: [0, 0, 1.999] }])
  expect(point(near[2]!)[2]).toBeCloseTo(1.999, 4)
  const opposite = ik.solve([{ node: 2, target: [-4, 0, 0] }])
  expect(point(opposite[2]!)[0]).toBeCloseTo(-2, 3)
  expect(Math.hypot(...point(opposite[1]!))).toBeCloseTo(1)
})

it('aligns facing, compensates a rotated joint basis and scales only root travel by target proportions', () => {
  const h = Math.SQRT1_2
  const source = rig([{ children: [1] }, { translation: [1, 0, 0], children: [2] }, { translation: [1, 0, 0] }])
  const target = rig([
    { translation: [10, 0, 0], rotation: [0, 0, h, h], children: [1] },
    { translation: [2, 0, 0], rotation: [0, h, 0, h], children: [2] },
    { translation: [0, 0, 3] },
  ])
  const ik = createFullBodyIK3D(source, { limits: { 0: 0 } })
  const retarget = createRetarget3D(ik, target, [[0, 0], [1, 1], [2, 2]])
  ik.solve([{ node: 0, target: [1, 0, 0] }, { node: 2, target: [2, 1, 0] }])
  const pose = retarget.apply()
  expect(point(pose[0]!)[1]).toBeCloseTo(2.5)
  expect(point(pose[1]!)[1]).toBeCloseTo(4.5)
  expect(point(pose[2]!)[0]).toBeCloseTo(7)
  expect(point(pose[2]!)[1]).toBeCloseTo(4.5)
  expect(point(pose[2]!)[2]).toBeCloseTo(0)
  ik.solve([])
  expect(point(retarget.apply()[2]!)[1]).toBeCloseTo(5)
  expect(point(target.nodes[0]!)).toEqual([10, 0, 0])
})

it('rejects foreign roots, inconsistent bone maps and nonrigid transforms', () => {
  const source = rig([{}, {}])
  const ik = createFullBodyIK3D(source)
  expect(() => ik.solve([{ node: 1, target: [0, 0, 0] }])).toThrow(/subtree/)
  expect(() => createRetarget3D(source, source, [[1, 0]])).toThrow(/root/)
  expect(() => createRetarget3D(source, source, [[0, 0], [1, 0]])).toThrow(/pair/)
  expect(() => createFullBodyIK3D(rig([{ scale: [1, 2, 1] }]))).toThrow(/rigid/)
})
