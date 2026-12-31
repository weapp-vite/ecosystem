import type { GltfInput } from '../../3d/gltf'
import type { Animation } from '../../3d/gltfAnimation'
import type { NodeSpec } from '../../3d/gltfScene'
import { check, integer } from '../../3d/gltf'
import { track } from '../../3d/gltfAnimation'
import { transform } from '../../3d/gltfScene'
import { multiplyLeft } from '../../3d/matrices'
import { initialWeights } from './morph'
import { normalize } from './rigid'

type Path = Animation['channels'][number]['target']['path']

/** 下标与 glTF nodes 一致，世界矩阵为列主序。静态 matrix 节点以矩阵为准。 */
export interface CharacterNode3D {
  readonly name?: string
  readonly mesh?: number
  readonly parent: number | null
  readonly matrix?: number[]
  readonly translation: number[]
  readonly rotation: number[]
  readonly scale: number[]
  readonly weights: number[]
  readonly worldMatrix: Float32Array
}

export interface CharacterTrack {
  node: number
  path: Path
  rest: number[]
  target: number[]
  cursor: number
  sample: (this: CharacterTrack, t: number) => void
}

function characterTrack(input: GltfInput, sampler: Animation['samplers'][number], path: Path, rest: number[]) {
  const curve = track(input, sampler, path === 'rotation', path === 'weights' ? rest.length : 0)
  if (path === 'rotation' && curve.mode !== 'CUBICSPLINE') {
    // 插值器会在段内走短弧；关键帧本身也要保持符号连续，否则 180° 端点的部分权重会反向。
    const { data } = curve
    for (let i = 0; i < data.length; i += 4) {
      let dot = 0
      for (let j = 0; j < 4; j++) {
        dot += data[i + j]! * (i ? data[i + j - 4]! : rest[j]!)
      }
      if (dot < 0) {
        for (let j = 0; j < 4; j++) {
          data[i + j] = -data[i + j]!
        }
      }
    }
  }
  return curve
}

export function characterRig(input: GltfInput, rootIndex?: number) {
  const doc = input.doc as GltfInput['doc'] & { nodes?: NodeSpec[], animations?: Animation[] }
  const specs = doc.nodes
  check(specs?.length && specs.length <= 65536, 'character nodes')
  let remaining = 4_000_000
  const nodes = specs.map((spec) => {
    const worldMatrix = transform(spec)
    const weights = initialWeights(input, spec.mesh, spec.weights, remaining)
    remaining -= weights.length
    const rotation = spec.rotation?.slice() ?? [0, 0, 0, 1]
    normalize(rotation)
    return {
      name: spec.name,
      mesh: spec.mesh,
      parent: null as number | null,
      matrix: spec.matrix?.slice(),
      translation: spec.translation?.slice() ?? [0, 0, 0],
      rotation,
      scale: spec.scale?.slice() ?? [1, 1, 1],
      weights,
      worldMatrix,
    }
  })
  for (let i = 0; i < specs.length; i++) {
    for (const child of specs[i]!.children ?? []) {
      check(integer(child) && nodes[child]?.parent === null, 'node hierarchy')
      nodes[child]!.parent = i
    }
  }
  const order: number[] = []
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i]!.parent === null) {
      order.push(i)
    }
  }
  for (let i = 0; i < order.length; i++) {
    for (const child of specs[order[i]!]!.children ?? []) {
      order.push(child)
    }
  }
  check(order.length === nodes.length, 'node hierarchy')
  const root = rootIndex ?? order[0]!
  check(integer(root) && nodes[root], 'motion root')
  const rest = new Map<number[], number[]>()
  const clips = (doc.animations ?? []).map((spec, index) => {
    const channels: CharacterTrack[] = []
    const motion: CharacterTrack[] = []
    const used = new Set<number[]>()
    let duration = 0
    for (const channel of spec.channels) {
      const { node, path } = channel.target
      const pose = nodes[node]
      check(integer(node) && pose && (path === 'weights' || (!pose.matrix && (path === 'translation' || path === 'rotation' || path === 'scale'))), 'animation target')
      const out = pose[path]
      check(!used.has(out) && out.length, 'animation path')
      used.add(out)
      const sampler = spec.samplers[channel.sampler]
      check(integer(channel.sampler) && sampler, 'animation sampler')
      const count = doc.accessors?.[sampler.output]?.count
      check(count !== undefined && integer(count), 'animation output')
      remaining -= count * (path === 'weights' ? 1 : out.length)
      check(remaining >= 0, 'animation sample budget')
      const data = characterTrack(input, sampler, path, out)
      duration = Math.max(duration, data.times[data.times.length - 1]!)
      if (!rest.has(out)) {
        rest.set(out, out.slice())
      }
      const curve = { node, path, rest: rest.get(out)!, target: out.slice(), cursor: 0, sample: data.sample }
      channels.push(curve)
      if (node === root && (path === 'rotation' || path === 'translation')) {
        motion.push(curve)
      }
    }
    return { name: spec.name ?? `clip-${index}`, duration, channels, motion }
  })
  const animated = Array.from(rest, ([out, initial]) => ({ out, initial }))
  function reset() {
    for (const { out, initial } of animated) {
      for (let i = 0; i < out.length; i++) {
        out[i] = initial[i]!
      }
    }
  }
  function update() {
    for (const i of order) {
      const node = nodes[i]!
      if (node.matrix) {
        node.worldMatrix.set(node.matrix)
      }
      else {
        transform(node, node.worldMatrix)
      }
      if (node.parent !== null) {
        multiplyLeft(node.worldMatrix, nodes[node.parent]!.worldMatrix)
      }
      check(node.worldMatrix.every(Number.isFinite), 'world matrix')
    }
  }
  update()
  return { nodes, root, clips, reset, update }
}
