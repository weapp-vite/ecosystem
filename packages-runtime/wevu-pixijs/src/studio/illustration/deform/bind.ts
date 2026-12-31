import type { Json } from '../json'
import type { Bone, JointMatrix, Matrix } from '../rig'
import { concatenate, localMatrix } from '../constraints/world'
import { integer, num } from '../json'
import { dragonPose } from '../pose'

/** 先逐项检查再分配缓冲区，避免稀疏数组或数值窄化产生无效坐标。 */
export function numbers(data: unknown): number[] {
  if (!Array.isArray(data)) {
    throw new TypeError('Expected a mesh data array')
  }
  for (let i = 0; i < data.length; i++) {
    if (!Number.isFinite(Math.fround(num(data[i])))) {
      throw new RangeError('Mesh value outside float range')
    }
  }
  return data
}

interface Binding extends JointMatrix {
  bone: Bone
  local: Matrix
}

/** 普通骨骼只合成一次，曲面则保留逐顶点变换所需的局部绑定。 */
export function compose(binding: Binding) {
  const { bone, local, world } = binding
  if (bone.surface) {
    binding.surface = bone.surface
    return
  }
  concatenate(world, bone.world, local)
}

/** 无权重的 DragonBones 网格使用显示对象变换，顶点已相对其原点。 */
export function displayBinding(item: Json, bone: Bone): Binding {
  const local = localMatrix(dragonPose(item))
  return { bone, local, world: { ...local } }
}

// 先在槽位坐标系内做 FFD，再乘 inverse(bonePose) × slotPose。
// 这样同一顶点的不同权重共享一对偏移，平移也只作用于顶点而不作用于向量。
function relative(slot: number[], poses: number[], i: number): Matrix {
  const a = poses[i]!
  const b = poses[i + 1]!
  const c = poses[i + 2]!
  const d = poses[i + 3]!
  const x = slot[4]! - poses[i + 4]!
  const y = slot[5]! - poses[i + 5]!
  const det = a * d - b * c
  if (!det) {
    throw new RangeError('Singular DragonBones bonePose')
  }
  return {
    a: (d * slot[0]! - c * slot[1]!) / det,
    b: (a * slot[1]! - b * slot[0]!) / det,
    c: (d * slot[2]! - c * slot[3]!) / det,
    d: (a * slot[3]! - b * slot[2]!) / det,
    x: (d * x - c * y) / det,
    y: (a * y - b * x) / det,
  }
}

function palette(item: Json, bones: readonly Bone[], bindings: Binding[]) {
  const joints = new Map<number, JointMatrix>()
  const slot = item.bonePose === undefined ? undefined : numbers(item.slotPose)
  const poses = numbers(slot ? item.bonePose : item.bones)
  const stride = slot ? 7 : 1
  if ((slot && slot.length !== 6) || !poses.length || poses.length % stride) {
    throw new RangeError('Invalid DragonBones slotPose or bonePose')
  }
  for (let i = 0; i < poses.length; i += stride) {
    const id = integer(poses[i])
    const bone = bones[id]
    if (!bone || joints.has(id)) {
      throw new RangeError(`Invalid DragonBones bind bone: ${id}`)
    }
    if (slot) {
      const local = relative(slot, poses, i + 1)
      const bind = { bone, local, world: { ...local } }
      bindings.push(bind)
      joints.set(id, bind)
    }
    else {
      // 新版 bones + weights 直接按权重依次存放骨骼局部坐标。
      joints.set(id, bone)
    }
  }
  return joints
}

export interface Skin {
  vertices: Float32Array
  perVertex: boolean
  bindings: Binding[]
  joints: JointMatrix[]
  weights: Float32Array
  /** 每个顶点在连续权重数组中的末尾（不含）。 */
  ends: Uint32Array
}

/** Spine 每项权重内嵌局部坐标；DragonBones 用独立的顶点、骨骼与权重数组。 */
export function skin(count: number, bones: readonly Bone[], data: number[], dragon?: Json): Skin {
  const stride = dragon ? 2 : 4
  const size = (data.length - count) / stride
  if (size < count || !Number.isInteger(size)) {
    throw new RangeError('Invalid mesh weight data length')
  }
  const bindings: Binding[] = []
  const lookup = dragon && palette(dragon, bones, bindings)
  const perVertex = dragon?.bonePose !== undefined
  const source = dragon && numbers(dragon.vertices)
  if (source && source.length !== (perVertex ? count : size) * 2) {
    throw new RangeError('Invalid DragonBones weighted vertex count')
  }
  const vertices = source ? new Float32Array(source) : new Float32Array(size * 2)
  const joints: JointMatrix[] = []
  const weights = new Float32Array(size)
  const ends = new Uint32Array(count)
  const seen = new Set<number>()
  let cursor = 0
  for (let v = 0; v < count; v++) {
    const influences = integer(data[cursor++], 1)
    if (influences > bones.length || cursor + influences * stride > data.length) {
      throw new RangeError('Invalid mesh influence count')
    }
    seen.clear()
    let total = 0
    for (let k = 0; k < influences; k++) {
      const id = integer(data[cursor++])
      const joint = lookup ? lookup.get(id) : bones[id]
      if (!joint || seen.has(id)) {
        throw new RangeError(`Invalid mesh influence bone: ${id}`)
      }
      seen.add(id)
      const j = joints.length
      joints.push(joint)
      if (!dragon) {
        vertices[j * 2] = data[cursor++]!
        vertices[j * 2 + 1] = -data[cursor++]!
      }
      const weight = data[cursor++]!
      if (weight < 0 || weight > 1) {
        throw new RangeError('Invalid mesh weight')
      }
      weights[j] = weight
      total += weight
    }
    // 导出时权重会舍入；保留原值，不在运行时重新归一化。
    if (Math.abs(total - 1) > 0.01) {
      throw new RangeError('Mesh weights must sum to one')
    }
    ends[v] = joints.length
  }
  if (cursor !== data.length) {
    throw new RangeError('Unexpected trailing mesh weights')
  }
  return { vertices, perVertex, bindings, joints, weights, ends }
}
