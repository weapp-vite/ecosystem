import type { GltfAccessor, GltfInput, readPrimitive } from './gltf'
import type { GltfNode, SceneSpec } from './gltfScene'
import type { Material3D } from './material'
import { check, integer } from './gltf'
import { gpuSkin, SkinCapabilityError } from './gltfGpu'
import { faceNormals } from './material'
import { multiplyLeft } from './matrices'

export interface Skin {
  joints: number[]
  inverseBindMatrices?: number
  skeleton?: number
}

export interface MorphNode extends GltfNode {
  weights?: number[]
}

export type MorphBinder = (
  node: MorphNode,
  index: number,
  part: { vertices: Float32Array, normals?: Float32Array },
  indices: GltfAccessor | undefined,
  gpu: boolean,
  material?: Material3D,
) => {
  positions: Float32Array
  normals?: Float32Array
  update: () => void
  dynamic?: { dirty: boolean }
} | undefined

export interface AnimationInput extends GltfInput {
  morphs?: () => MorphBinder
}

type Input = GltfInput

export function readBinds(input: Input, skin: Skin) {
  const ids = skin.joints
  check(Array.isArray(ids) && ids.length && ids.length <= 65536 && new Set(ids).size === ids.length, 'skin joints')
  const accessor = skin.inverseBindMatrices === undefined ? undefined : input.accessor(skin.inverseBindMatrices, 'MAT4', 'float')
  check(!accessor || accessor.count >= ids.length, 'inverse bind count')
  return ids.map((_, i) => {
    const bind = new Float32Array(16)
    if (accessor) {
      for (let j = 0; j < 16; j++) {
        bind[j] = accessor.read(i, j)
      }
      check(bind[3] === 0 && bind[7] === 0 && bind[11] === 0 && bind[15] === 1, 'inverse bind matrix')
    }
    else {
      bind[0] = bind[5] = bind[10] = bind[15] = 1
    }
    return bind
  })
}

export function readPalette(input: Input, skin: Skin, nodes: Map<number, GltfNode>, binds = readBinds(input, skin)) {
  const joints = skin.joints.map((id, i) => {
    const node = nodes.get(id)
    check(node, 'joint outside scene')
    return { bind: binds[i]!, world: node.worldMatrix, matrix: new Float32Array(16) }
  })
  return {
    joints,
    update() {
      for (const joint of joints) {
        joint.matrix.set(joint.bind)
        multiplyLeft(joint.matrix, joint.world)
      }
    },
  }
}

// 直接写世界坐标，网格模型矩阵保持单位阵；等价于先乘逆网格矩阵再应用网格变换。
function deform(m: Float32Array, src: Float32Array, dst: Float32Array, p: number, normals: Float32Array | undefined, out: Float32Array | undefined, morphOffset?: number) {
  const j = morphOffset ?? p
  const x = src[j]!
  const y = src[j + 1]!
  const z = src[j + 2]!
  for (let k = 0; k < 3; k++) {
    dst[p + k] = m[k]! * x + m[k + 4]! * y + m[k + 8]! * z + m[k + 12]!
  }
  if (!normals || !out) {
    return
  }
  const i = p / 2
  const n = morphOffset ?? i
  const a = normals[n]!
  const b = normals[n + 1]!
  const c = normals[n + 2]!
  let det = 0
  for (let k = 0; k < 3; k++) {
    const u = (k + 1) % 3
    const v = (k + 2) % 3
    const co = m[4 + u]! * m[8 + v]! - m[4 + v]! * m[8 + u]!
    det += m[k]! * co
    out[i + k] = a * co + b * (m[8 + u]! * m[v]! - m[8 + v]! * m[u]!) + c * (m[u]! * m[4 + v]! - m[v]! * m[4 + u]!)
  }
  const length = Math.hypot(out[i]!, out[i + 1]!, out[i + 2]!) * (det < 0 ? -1 : 1) || 1
  for (let k = i; k < i + 3; k++) {
    out[k] = out[k]! / length
  }
}

export function influences(input: Input, attributes: Record<string, number>, count: number, jointCount: number) {
  for (const name in attributes) {
    check(!/^(?:JOINTS|WEIGHTS)_(?![01]$)/.test(name), 'more than eight weights')
  }
  const width = attributes.JOINTS_1 === undefined && attributes.WEIGHTS_1 === undefined ? 4 : 8
  const sets = []
  for (let i = 0; i < width / 4; i++) {
    const joint = input.accessor(attributes[`JOINTS_${i}`]!, 'VEC4', 'joint')
    const weight = input.accessor(attributes[`WEIGHTS_${i}`]!, 'VEC4')
    check(joint.count === count && weight.count === count, 'skin count')
    sets.push({ joint, weight })
  }
  const slots = new Uint16Array(count * width)
  const factors = new Float32Array(count * width)
  for (let i = 0; i < count; i++) {
    let sum = 0
    const start = i * width
    for (let k = 0; k < width; k++) {
      const { joint, weight } = sets[k >> 2]!
      const id = joint.read(i, k & 3)
      const w = weight.read(i, k & 3)
      check(id < jointCount && w >= 0, 'skin influence')
      slots[start + k] = id
      factors[start + k] = w
      sum += w
    }
    check(sum > 0, 'zero weight sum')
    for (let k = start; k < start + width; k++) {
      factors[k] = factors[k]! / sum
    }
  }
  return { slots, factors, width }
}

export function packWeights(count: number, indices: { read: (i: number) => number } | undefined, weights: ReturnType<typeof influences>) {
  // GPU 每个骨架至多 256 关节。两组索引合成精确的 16 位整数，给实例基址留出第八个属性。
  const { width, slots, factors } = weights
  const stride = width + 4
  const data = new Float32Array(count * stride)
  for (let i = 0; i < count; i++) {
    const start = (indices ? indices.read(i) : i) * width
    const offset = i * stride
    for (let k = 0; k < 4; k++) {
      data[offset + k] = slots[start + k]! + (width === 8 ? 256 * slots[start + k + 4]! : 0)
    }
    for (let k = 0; k < width; k++) {
      data[offset + 4 + k] = factors[start + k]!
    }
  }
  return { data, stride }
}

function cpuMatrix(palette: ReturnType<typeof readPalette>, { slots, factors, width }: ReturnType<typeof influences>) {
  const matrix = new Float32Array(16)
  return (id: number) => {
    matrix.fill(0)
    for (let k = id * width; k < id * width + width; k++) {
      const w = factors[k]!
      if (w) {
        const m = palette.joints[slots[k]!]!.matrix
        for (let j = 0; j < 15; j++) {
          matrix[j] = matrix[j]! + m[j]! * w
        }
      }
    }
    return matrix
  }
}

export function skinBindings(input: AnimationInput, gpu: boolean) {
  const bindMorph = input.morphs?.()
  let gpuMeshes = 0
  const doc = input.doc as Input['doc'] & SceneSpec & { skins?: Skin[] }
  const initializers: (() => void)[] = []
  const updates: (() => void)[] = []
  const palettes = new Map<number, ReturnType<typeof readPalette>>()
  const nodes = new Map<number, GltfNode>()
  let budget = 1_000_000
  function bind(node: GltfNode, index: number, part: ReturnType<typeof readPrimitive>, material?: Material3D) {
    const spec = doc.nodes![node.index]!
    const primitive = doc.meshes[spec.mesh!]!.primitives[index]!
    const { vertices } = part
    const positionCount = doc.accessors[primitive.attributes.POSITION!]!.count
    budget -= positionCount
    check(budget >= 0, 'animation vertex budget')
    const indices = primitive.indices === undefined ? undefined : input.accessor(primitive.indices, 'SCALAR')
    const skin = spec.skin === undefined ? undefined : doc.skins?.[spec.skin]
    check(spec.skin === undefined || (integer(spec.skin) && skin && Array.isArray(skin.joints) && skin.joints.length > 0), 'skin')
    const weights = skin && influences(input, primitive.attributes, positionCount, skin.joints.length)
    check(bindMorph || !primitive.targets?.length, 'morph targets: use withGltfMorphs')
    const morph = bindMorph?.(node, index, part, indices, gpu && !!skin, material)
    if (morph) {
      updates.push(morph.update)
    }
    let palette: ReturnType<typeof readPalette> | undefined
    if (skin) {
      initializers.push(() => {
        palette = palettes.get(spec.skin!)
        if (!palette) {
          palette = readPalette(input, skin, nodes)
          palettes.set(spec.skin!, palette)
        }
      })
    }
    if (gpu && skin && weights) {
      if (skin.joints.length > 256) {
        throw new SkinCapabilityError('GPU skin joint budget exceeded')
      }
      const matrices = new Float32Array(skin.joints.length * 16)
      const packed = packWeights(vertices.length / 6, indices, weights)
      updates.push(() => {
        const joints = palette!.joints
        for (let k = 0; k < joints.length; k++) {
          matrices.set(joints[k]!.matrix, k * 16)
        }
      })
      gpuMeshes++
      return { material: gpuSkin(material, matrices, packed), dynamic: morph?.dynamic }
    }
    // 形变保留原始 XYZ 顺序，直接按索引蒙皮，不再展开一份动态顶点。
    const rest = morph ? morph.positions : vertices.slice()
    const normals = morph ? morph.normals : part.normals?.slice()
    const dynamic = { dirty: false }
    const first = indices ? new Int32Array(positionCount).fill(-1) : undefined
    const repeats = new Int32Array(vertices.length / 6).fill(-1)
    const ids = new Uint32Array(repeats.length)
    for (let i = 0; i < ids.length; i++) {
      const id = indices ? indices.read(i) : i
      ids[i] = id
      if (first) {
        repeats[i] = first[id]!
        first[id] = i
      }
    }
    let matrix: ((id: number) => Float32Array) | undefined
    if (!normals && material && material.prepareNormals) {
      part.normals = new Float32Array(ids.length * 3)
    }
    const flat = !normals && part.normals
    if (weights) {
      initializers.push(() => {
        matrix = cpuMatrix(palette!, weights)
      })
    }
    updates.push(() => {
      for (let i = 0; i < ids.length; i++) {
        const previous = repeats[i]!
        if (previous >= 0) {
          for (let k = 0; k < 3; k++) {
            vertices[i * 6 + k] = vertices[previous * 6 + k]!
            if (normals && part.normals) {
              part.normals[i * 3 + k] = part.normals[previous * 3 + k]!
            }
          }
        }
        else {
          const id = ids[i]!
          deform(matrix ? matrix(id) : node.worldMatrix, rest, vertices, i * 6, normals, part.normals, morph ? id * 3 : undefined)
        }
      }
      if (flat) {
        faceNormals(vertices, ids.length, flat)
      }
      dynamic.dirty = true
    })
    return { dynamic }
  }
  return {
    bind,
    get gpuMeshes() { return gpuMeshes },
    init(scene: GltfNode[]) {
      for (const node of scene) {
        nodes.set(node.index, node)
        for (const mesh of node.meshes) {
          mesh.position.fill(0)
        }
      }
      for (const init of initializers) {
        init()
      }
      initializers.length = 0
    },
    update() {
      for (const palette of palettes.values()) {
        palette.update()
      }
      for (const update of updates) {
        update()
      }
    },
  }
}
