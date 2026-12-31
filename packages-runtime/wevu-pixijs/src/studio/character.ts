import type { GltfMeshOptions } from '../3d/gltf'
import type { AnimationClip } from '../3d/gltfAnimation'
import type { CharacterNode3D, CharacterTrack } from './character/rig'
import type { RootMotion3D } from './character/rigid'
import { check, integer, openGltf } from '../3d/gltf'
import { bindMorph } from './character/morph'
import { characterRig } from './character/rig'
import { appendCycles, compose, mixRotation, rigid } from './character/rigid'

export type { CharacterNode3D, RootMotion3D }
export { createFullBodyIK3D, createRetarget3D } from './character/body'
export type { BodyGoal3D, BodyIKOptions3D } from './character/body'
export { createGarment3D } from './character/garment'
export type { GarmentOptions3D } from './character/garment'
export { withGltfMorphs } from './character/morph'
export { withSparseGltf } from './sparseGltf'

export interface CharacterOptions3D extends Pick<GltfMeshOptions, 'resolveBuffer'> {
  /** 提取运动的 glTF 节点下标，默认首个无父节点的节点。 */
  root?: number
}

export interface CharacterLayer3D {
  /** glTF 动画下标或名称，重名时取第一个。 */
  clip: number | string
  /** 片段内的绝对秒数，可倒放或跨越多圈。默认循环。 */
  time: number
  loop?: boolean
  /** 0 到 1。覆盖仅更改有轨道的属性；叠加相对绑定姿态的差值或局部旋转。 */
  weight?: number
  mode?: 'override' | 'additive'
  /** 节点下标 → 0 到 1，乘以层权重。传入遮罩时缺省节点权重为 0，不向子节点扩散。 */
  mask?: { readonly [node: number]: number | undefined }
  /** 此层根平移与旋转停在首帧，避免与外部应用的根运动重复。 */
  inPlace?: boolean
}

export interface GltfCharacter3D {
  readonly clips: readonly AnimationClip[]
  readonly nodes: readonly CharacterNode3D[]
  readonly root: number
  /** 从绑定姿态起按数组顺序合成。复用 nodes 和其中的所有数组。 */
  sample: (layers: readonly CharacterLayer3D[]) => readonly CharacterNode3D[]
  /** 单层从 from 秒到 layer.time 的局部刚体增量。考虑遮罩和权重，忽略 inPlace；复用返回值，不修改姿态。 */
  rootMotion: (layer: CharacterLayer3D, from?: number) => RootMotion3D
  /** 绑定图元的 POSITION / NORMAL 形变，调用返回函数以当前节点权重求值，结果复用原顶点顺序。 */
  bindMorph: (node: number, primitive?: number) => () => { positions: Float32Array, normals?: Float32Array }
}

function phase(time: number, duration: number, loop = true) {
  if (!loop || !duration) {
    return Math.max(0, Math.min(time, duration))
  }
  const remainder = time % duration
  return remainder < 0 ? duration + remainder : remainder
}

function blend(curve: CharacterTrack, out: number[], layer: CharacterLayer3D, time: number) {
  const mask = layer.mask ? layer.mask[curve.node] ?? 0 : 1
  check(Number.isFinite(mask) && mask >= 0 && mask <= 1, 'bone mask')
  const weight = mask * (layer.weight ?? 1)
  if (!weight) {
    return
  }
  curve.sample(time)
  const additive = layer.mode === 'additive'
  if (curve.path === 'rotation') {
    mixRotation(out, curve.target, curve.rest, weight, additive)
    return
  }
  if (weight === 1 && !additive) {
    for (let i = 0; i < out.length; i++) {
      out[i] = curve.target[i]!
    }
    return
  }
  for (let i = 0; i < out.length; i++) {
    const base = additive ? curve.rest[i]! : out[i]!
    out[i] = out[i]! + (curve.target[i]! - base) * weight
  }
}

/** 同步读取 glTF 2.0 或 GLB。按原始节点下标保留整个层级，不创建渲染器、计时器或宿主资源。 */
export function createGltfCharacter3D(source: unknown, options: CharacterOptions3D = {}): GltfCharacter3D {
  const input = openGltf(source, options)
  const { nodes, root, clips, reset, update } = characterRig(input, options.root)
  const names = new Map<string, number>()
  for (let i = 0; i < clips.length; i++) {
    const name = clips[i]!.name
    if (!names.has(name)) {
      names.set(name, i)
    }
  }
  function resolve(layer: CharacterLayer3D) {
    const index = typeof layer.clip === 'string' ? names.get(layer.clip) : layer.clip
    const weight = layer.weight ?? 1
    check(index !== undefined && integer(index) && clips[index], 'animation clip')
    check(Number.isFinite(layer.time) && Number.isFinite(weight) && weight >= 0 && weight <= 1
      && (layer.mode === undefined || layer.mode === 'override' || layer.mode === 'additive'), 'animation layer')
    return clips[index]!
  }
  const initial = nodes[root]!
  const translation = initial.translation.slice()
  const rotation = initial.rotation.slice()
  function sampleRoot(out: RootMotion3D, curves: CharacterTrack[], layer: CharacterLayer3D, time: number) {
    for (let i = 0; i < 3; i++) {
      out.translation[i] = translation[i]!
    }
    for (let i = 0; i < 4; i++) {
      out.rotation[i] = rotation[i]!
    }
    for (const curve of curves) {
      blend(curve, curve.path === 'rotation' ? out.rotation : out.translation, layer, time)
    }
  }
  const a = rigid()
  const b = rigid()
  const start = rigid()
  const cycle = rigid()
  const delta = rigid()
  return {
    root,
    nodes,
    clips: clips.map(({ name, duration }) => ({ name, duration })),
    sample(layers) {
      reset()
      for (const layer of layers) {
        const clip = resolve(layer)
        const time = phase(layer.time, clip.duration, layer.loop)
        for (const curve of clip.channels) {
          const hold = layer.inPlace && curve.node === root && (curve.path === 'rotation' || curve.path === 'translation')
          blend(curve, nodes[curve.node]![curve.path], layer, hold ? 0 : time)
        }
      }
      update()
      return nodes
    },
    rootMotion(layer, from = 0) {
      check(Number.isFinite(from), 'root motion time')
      const { motion, duration } = resolve(layer)
      const { time, loop = true } = layer
      const laps = loop && duration ? Math.floor(time / duration) - Math.floor(from / duration) : 0
      sampleRoot(a, motion, layer, phase(from, duration, loop))
      sampleRoot(b, motion, layer, phase(time, duration, loop))
      if (!laps) {
        compose(delta, a, b, true)
        return delta
      }
      // A⁻¹ S (S⁻¹ E)^laps S⁻¹ B。倒放取周期逆变换，不直接对位移取负。
      sampleRoot(start, motion, layer, 0)
      sampleRoot(cycle, motion, layer, duration)
      if (laps < 0) {
        compose(cycle, cycle, start, true)
      }
      else {
        compose(cycle, start, cycle, true)
      }
      compose(delta, a, start, true)
      appendCycles(delta, cycle, Math.abs(laps))
      compose(b, start, b, true)
      compose(delta, delta, b)
      return delta
    },
    bindMorph(node, primitive = 0) {
      const pose = nodes[node]
      check(integer(node) && pose?.mesh !== undefined, 'morph node')
      return bindMorph(input, pose.mesh, primitive, pose.weights)
    },
  }
}
