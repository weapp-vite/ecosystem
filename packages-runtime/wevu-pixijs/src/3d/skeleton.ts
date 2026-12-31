import type { Mesh3D } from './types'
import { multiplyLeft, writeModel } from './matrices'

export interface Bone3D {
  /** 父骨骼下标，根节点用 -1，父节点必须排在子节点前。 */
  parent: number
  /** 绑定姿态下相对父节点的位移，局部轴与模型轴一致。 */
  offset: readonly [number, number, number]
}

/** 每根骨骼依次使用 XYZ 弧度，按局部轴最短角差混合。矩阵为列主序，采样不新建数组。 */
export function createSkeleton3D(bones: readonly Bone3D[]) {
  if (!bones.length) {
    throw new RangeError('Empty skeleton')
  }
  const palette = new Float32Array(bones.length * 16)
  const joints: { parent: number, bind: number[], matrix: Float32Array, world: Float32Array, local: Pick<Mesh3D, 'position' | 'rotation' | 'scale'> }[] = []
  for (let i = 0; i < bones.length; i++) {
    const { parent, offset } = bones[i]!
    if (!Number.isInteger(parent) || parent < -1 || parent >= i || offset.length !== 3 || !offset.every(Number.isFinite)) {
      throw new RangeError('Invalid bone parent or offset')
    }
    // 绑定位置与世界矩阵逐层使用相同的 Float32 舍入，静止时平移精确抵消。
    const bind = offset.map((n, k) => Math.fround(Math.fround(n) + (parent < 0 ? 0 : joints[parent]!.bind[k]!)))
    const matrix = palette.subarray(i * 16, i * 16 + 16)
    matrix[0] = matrix[5] = matrix[10] = matrix[15] = 1
    joints.push({ parent, bind, matrix, world: new Float32Array(16), local: { position: [...offset], rotation: [0, 0, 0], scale: [1, 1, 1] } })
  }
  function pose(from: ArrayLike<number>, to: ArrayLike<number> = from, mix = 0) {
    if (from.length !== joints.length * 3 || to.length !== from.length || !(mix >= 0 && mix <= 1)) {
      throw new RangeError('Invalid skeleton pose or blend')
    }
    for (let i = 0; i < joints.length; i++) {
      const { rotation } = joints[i]!.local
      for (let k = 0; k < 3; k++) {
        const a = from[i * 3 + k]!
        const delta = to[i * 3 + k]! - a
        if (!Number.isFinite(a) || !Number.isFinite(delta)) {
          throw new RangeError('Invalid bone angle')
        }
        rotation[k] = !mix || !delta ? a : a + Math.atan2(Math.sin(delta), Math.cos(delta)) * mix
      }
    }
    for (let i = 0; i < joints.length; i++) {
      const { parent, world, local, matrix, bind } = joints[i]!
      writeModel(world, local)
      if (parent >= 0) {
        multiplyLeft(world, joints[parent]!.world)
      }
      // 绑定姿态只有平移，逆绑定矩阵等价于抵消旋转后的绑定位置。
      matrix.set(world)
      for (let k = 0; k < 3; k++) {
        matrix[12 + k] = world[12 + k]! - world[k]! * bind[0]! - world[k + 4]! * bind[1]! - world[k + 8]! * bind[2]!
      }
    }
    return palette
  }
  /** 预绑定交错 XYZRGB 和每顶点 1–4 个骨骼影响；返回的采样函数复用输出，不覆盖绑定姿态。 */
  function skin(vertices: Float32Array, indices: ArrayLike<number>, weights: ArrayLike<number>) {
    const count = vertices.length / 6
    const stride = indices.length / count
    if (!Number.isInteger(count) || !Number.isInteger(stride) || stride < 1 || stride > 4 || weights.length !== indices.length) {
      throw new RangeError('Invalid skin layout')
    }
    const slots = new Uint32Array(indices.length)
    const factors = new Float32Array(indices.length)
    for (let i = 0; i < indices.length; i += stride) {
      let sum = 0
      for (let k = i; k < i + stride; k++) {
        const joint = indices[k]!
        const weight = weights[k]!
        if (!Number.isInteger(joint) || joint < 0 || joint >= joints.length || !Number.isFinite(weight) || weight < 0) {
          throw new RangeError('Invalid joint or weight')
        }
        slots[k] = joint * 16
        sum += weight
      }
      if (!Number.isFinite(sum) || !sum) {
        throw new RangeError('Invalid weight sum')
      }
      for (let k = i; k < i + stride; k++) {
        factors[k] = weights[k]! / sum
      }
    }
    const output = new Float32Array(vertices)
    return () => {
      for (let i = 0; i < count; i++) {
        const p = i * 6
        const x = vertices[p]!
        const y = vertices[p + 1]!
        const z = vertices[p + 2]!
        for (let row = 0; row < 3; row++) {
          let value = 0
          for (let k = i * stride; k < (i + 1) * stride; k++) {
            const j = slots[k]! + row
            value += factors[k]! * (palette[j]! * x + palette[j + 4]! * y + palette[j + 8]! * z + palette[j + 12]!)
          }
          output[p + row] = value
        }
      }
      return output
    }
  }
  return { palette, pose, skin }
}
