import type { Json } from '../illustration/json'
import type { Sections } from './sections'
import { integer, list, name } from '../illustration/json'
import { check } from './sections'

interface Geometry {
  uvs: number[]
  triangles: number[]
  vertices: number[]
  bones?: number[]
  weights?: number[]
}

interface Display {
  skin: string
  slot: string
  name: string
}

interface Mesh {
  geometry: Geometry
  targets: Display[]
}

export type Binding = Mesh | { geometry: { vertices: number[] }, bone: string }

function weights({ ints, floats }: Sections, offset: number, count: number, boneCount: number) {
  const size = integer(ints.get(offset), 1)
  let value = ints.address(offset + 1)
  const bones = ints.values(offset + 2, size)
  check(new Set(bones).size === size && bones.every(id => id >= 0 && id < boneCount), 'bone palette')
  let cursor = offset + 2 + size
  const vertices: number[] = []
  const weights: number[] = []
  const used = new Set<number>()
  for (let i = 0; i < count; i++) {
    const influences = ints.get(cursor++)
    check(influences > 0 && influences <= size, 'influence count')
    weights.push(influences)
    used.clear()
    let total = 0
    for (let j = 0; j < influences; j++) {
      // 二进制的索引指向网格调色板，JSON 的索引直接指向骨架骨骼。
      const bone = bones[ints.get(cursor++)]
      check(bone !== undefined && !used.has(bone), 'influence bone')
      used.add(bone)
      const weight = floats.get(value++)
      check(weight >= 0 && weight <= 1, 'weight')
      total += weight
      weights.push(bone, weight)
      vertices.push(floats.get(value++), floats.get(value++))
    }
    check(Math.abs(total - 1) <= 0.01, 'weight sum')
  }
  return { bones, weights, vertices }
}

function geometry(data: Sections, offset: number, boneCount: number): Geometry {
  const { ints, floats } = data
  const count = integer(ints.get(offset), 3)
  const triangleCount = integer(ints.get(offset + 1), 1)
  const start = ints.address(offset + 2)
  const binding = ints.address(offset + 3)
  const triangles = ints.values(offset + 4, triangleCount * 3)
  check(triangles.every(index => index >= 0 && index < count), 'triangle index')
  const uvs = floats.values(start + 2 * count, 2 * count)
  check(uvs.every(value => value >= 0 && value <= 1), 'mesh UV')
  if (binding === 0xFFFF) {
    return { uvs, triangles, vertices: floats.values(start, 2 * count) }
  }
  return { uvs, triangles, ...weights(data, binding, count, boneCount) }
}

/** 跨皮肤共享的附件只展开一次几何数据。 */
function meshBindings(data: Sections, armature: Json, boneCount: number) {
  const meshes = new Map<number, Mesh>()
  const aliases: { item: Json, target: Display }[] = []
  for (const skin of list(armature.skin)) {
    for (const slot of list(skin.slot)) {
      for (const item of list(slot.display)) {
        if (item.type !== 'mesh' && item.type !== 2) {
          continue
        }
        const target = { skin: name(skin.name || 'default'), slot: name(slot.name), name: name(item.name || item.path) }
        if (item.share) {
          aliases.push({ item, target })
          continue
        }
        const offset = integer(item.offset)
        let mesh = meshes.get(offset)
        if (!mesh) {
          mesh = { geometry: geometry(data, offset, boneCount), targets: [] }
          meshes.set(offset, mesh)
        }
        mesh.targets.push(target)
        Object.assign(item, mesh.geometry)
        delete item.offset
      }
    }
  }
  for (const { item, target } of aliases) {
    const skin = item.skin || 'default'
    let mesh: Mesh | undefined
    for (const candidate of meshes.values()) {
      if (candidate.targets.some(t => t.skin === skin && t.slot === target.slot && t.name === item.share)) {
        mesh = candidate
        break
      }
    }
    check(mesh, 'shared mesh reference')
    Object.assign(item, mesh.geometry)
    if ((item.inheritDeform ?? item.inheritFFD) !== false) {
      mesh.targets.push(target)
    }
  }
  return meshes
}

/** Surface 与插槽网格共用几何地址空间，但只有网格允许通过 share 复用。 */
export function bindings(data: Sections, armature: Json) {
  const bones = list(armature.bone)
  const result: Map<number, Binding> = meshBindings(data, armature, bones.length)
  const { ints, floats } = data
  for (const bone of bones) {
    if (bone.type !== 1 && bone.type !== 'surface') {
      continue
    }
    const offset = integer(bone.offset)
    const count = (integer(bone.segmentX, 1) + 1) * (integer(bone.segmentY, 1) + 1)
    check(!result.has(offset) && ints.get(offset) === count && ints.get(offset + 1) === 0 && ints.get(offset + 3) === -1, 'surface geometry')
    // 原始顶点已按行对应 [-200, 200] 网格，保留作者调整后的坐标。
    const vertices = floats.values(ints.address(offset + 2), count * 2)
    result.set(offset, { geometry: { vertices }, bone: name(bone.name) })
    bone.vertices = vertices
    delete bone.offset
  }
  return result
}
