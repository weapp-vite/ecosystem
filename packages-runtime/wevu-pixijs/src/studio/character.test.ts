import { expect, it } from 'vitest'
import { createGltfCharacter3D } from './character'

const h = Math.SQRT1_2

function fixture() {
  const data: number[] = []
  const accessors: { type: string, count: number, byteOffset: number, componentType: number, bufferView: number }[] = []
  function add(width: number, values: number[]) {
    const type = width === 1 ? 'SCALAR' : `VEC${width}`
    const index = accessors.push({ type, count: values.length / width, byteOffset: data.length * 4, componentType: 5126, bufferView: 0 }) - 1
    data.push(...values)
    return index
  }
  const input = add(1, [0, 1])
  function clip(name: string, tracks: [number, string, number, string?][]) {
    return {
      name,
      channels: tracks.map(([node, path], sampler) => ({ sampler, target: { node, path } })),
      samplers: tracks.map(([, , output, interpolation]) => ({ input, output, interpolation })),
    }
  }
  const animations = [
    clip('turn', [
      [0, 'translation', add(3, [5, 2, 0, 5, 4, 0])],
      [0, 'rotation', add(4, [0, 0, h, h, 0, 0, -1, 0])],
    ]),
    clip('reach', [
      [1, 'rotation', add(4, [0, 0, 0, 1, 0, 0, h, h])],
      [1, 'scale', add(3, [1, 1, 1, 1, 3, 1])],
      [2, 'translation', add(3, [0, 1, 0, 0, 2, 0]), 'STEP'],
    ]),
    clip('tilt', [
      [1, 'rotation', add(4, [0, h, 0, h, -0.5, -0.5, 0.5, -0.5])],
      [2, 'translation', add(3, [0, 1, 0, 0, 9, 0])],
    ]),
    clip('face', [
      [2, 'weights', add(1, [0, 0, 0, 1, 2, 0, 0, 0, 1, 0, 0, 0]), 'CUBICSPLINE'],
      [4, 'weights', add(1, [0, 0, 1, -1])],
    ]),
  ]
  const attributes = { POSITION: add(3, [0, 0, 0, 1, 0, 0, 0, 1, 0]) }
  const targets = [{ POSITION: add(3, [2, 0, 0, 0, 0, 0, 0, 0, 0]) }, { POSITION: add(3, [0, 4, 0, 0, 0, 0, 0, 0, 0]) }]
  const bytes = new Float32Array(data).buffer
  const doc = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [3, 4] }],
    nodes: [
      { children: [1] },
      { children: [2], rotation: [0, h, 0, h] },
      { translation: [0, 1, 0], mesh: 0, weights: [0, 0.25] },
      { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1], children: [0] },
      { mesh: 0 },
    ],
    meshes: [{ primitives: [{ attributes, targets }], weights: [0.5, 0] }],
    animations,
    accessors,
    buffers: [{ uri: 'motion.bin', byteLength: bytes.byteLength }],
    bufferViews: [{ buffer: 0, byteLength: bytes.byteLength }],
  }
  return { doc, create: () => createGltfCharacter3D(doc, { root: 0, resolveBuffer: () => bytes }) }
}

it('mixes local deltas on the right of a different base rotation and keeps masked descendants on their base clip', () => {
  const rig = fixture().create()
  const base = { clip: 'reach', time: 1, loop: false }
  const layer = { clip: 'tilt', time: 1, loop: false, mode: 'additive' as const, mask: { 1: 0.5 } }
  const hand = rig.sample([base, layer])[2]!
  expect(hand.worldMatrix[12]).toBeCloseTo(10 - 6 * h)
  expect(hand.worldMatrix[13]).toBeCloseTo(0)
  expect(hand.worldMatrix[14]).toBeCloseTo(6 * h)
  expect(hand.translation).toEqual([0, 2, 0])
  rig.sample([{ ...base, time: 0.5 }])
  expect(hand.worldMatrix[12]).toBeCloseTo(10 - 2 * h)
  expect(hand.worldMatrix[13]).toBeCloseTo(2 * h)
  expect(hand.worldMatrix[14]).toBeCloseTo(0)
  rig.sample([])
  expect(hand.worldMatrix[12]).toBe(10)
  expect(hand.worldMatrix[13]).toBe(1)
})

it('uses fractional override masks only on keyed components, and clamps non-looping time', () => {
  const rig = fixture().create()
  const layers = [
    { clip: 'reach', time: 4, loop: false },
    { clip: 'tilt', time: 0.5, weight: 0.5, mask: { 2: 0.5 } },
  ]
  const hand = rig.sample(layers)[2]!
  expect(hand.translation[1]).toBeCloseTo(2.75)
  expect(hand.worldMatrix[12]).toBeCloseTo(10 - 3 * 2.75)
  expect(() => rig.sample([{ clip: 1, time: 0, mask: { 1: -1 } }])).toThrow(/mask/)
})

it('composes multi-loop root deltas in the starting frame, including reverse playback and offsets', () => {
  const rig = fixture().create()
  const layer = { clip: 'turn', time: 2.5, inPlace: true }
  const root = rig.sample([layer])[0]!
  expect(root.worldMatrix[13]).toBe(2)
  const motion = rig.rootMotion(layer)
  expect(motion.translation[0]).toBeCloseTo(1)
  expect(motion.translation[1]).toBeCloseTo(2)
  expect(motion.rotation[2]! * motion.rotation[3]! * 2).toBeCloseTo(-h)
  expect(root.worldMatrix[13]).toBe(2)
  layer.time = 1.5
  const cross = rig.rootMotion(layer, 0.5)
  expect(cross.translation[0]).toBeCloseTo(Math.SQRT2)
  expect(cross.translation[1]).toBeCloseTo(0)
  layer.time = -1
  const reverse = rig.rootMotion(layer)
  expect(reverse.translation[0]).toBeCloseTo(0)
  expect(reverse.translation[1]).toBeCloseTo(2)
  expect(reverse.rotation[2]! * reverse.rotation[3]! * 2).toBeCloseTo(-1)
  const stop = rig.rootMotion({ ...layer, time: 8, loop: false })
  expect(stop.translation[0]).toBeCloseTo(2)
  expect(stop.translation[1]).toBeCloseTo(0)
  const masked = rig.rootMotion({ ...layer, mask: { 1: 1 } })
  expect(masked.translation).toEqual([0, 0, 0])
})

it('applies a weighted turn before accumulating each lap, including masked quarter-strength rotations', () => {
  const rig = fixture().create()
  const layer = { clip: 'turn', time: 0.5, weight: 0.5, mask: { 0: 0.5 } }
  const pose = rig.sample([layer])[0]!
  expect(pose.rotation[2]).toBeCloseTo(Math.sin(3 * Math.PI / 32))
  expect(pose.rotation[3]).toBeCloseTo(Math.cos(3 * Math.PI / 32))
  const partial = rig.rootMotion(layer)
  expect(partial.rotation[2]).toBeCloseTo(Math.sin(Math.PI / 32))
  expect(Math.hypot(...partial.translation)).toBeCloseTo(0.25)
  // 终点用负号等价四元数编码，不能在恰好 180° 时翻转半球。
  layer.time = 2
  const doubled = rig.rootMotion(layer)
  expect(doubled.rotation[2]).toBeCloseTo(Math.sin(Math.PI / 8))
  expect(doubled.rotation[3]).toBeCloseTo(Math.cos(Math.PI / 8))
  const periods = rig.rootMotion({ clip: 'turn', time: 4_000_001 })
  expect(periods.translation[0]).toBeCloseTo(2)
  expect(periods.translation[1]).toBeCloseTo(0)
})

it('evaluates packed cubic morph groups and blends independently for two instances of one mesh', () => {
  const rig = fixture().create()
  const hand = rig.bindMorph(2)
  const face = rig.bindMorph(4)
  expect(hand().positions[1]).toBe(1)
  expect(face().positions[0]).toBe(1)
  rig.sample([{ clip: 'face', time: 0.5 }])
  expect(hand().positions[0]).toBeCloseTo(1.5)
  expect(hand().positions[1]).toBeCloseTo(2)
  expect(face().positions[1]).toBeCloseTo(-2)
  rig.sample([{ clip: 'face', time: 0.5, weight: 0.5, mode: 'additive', mask: { 2: 1 } }])
  expect(hand().positions[0]).toBeCloseTo(0.75)
  expect(hand().positions[1]).toBeCloseTo(1.5)
  expect(face().positions[1]).toBe(0)
})

it('rejects cyclic joints and morph outputs whose width does not match the mesh', () => {
  const cycle = fixture()
  cycle.doc.nodes[1]!.children!.push(3)
  expect(cycle.create).toThrow(/hierarchy/)
  const invalid = fixture()
  const output = invalid.doc.animations[3]!.samplers[0]!.output
  invalid.doc.accessors[output]!.count = 6
  expect(invalid.create).toThrow(/morph keyframes/)
})
