import type { CharacterLayer3D, CharacterOptions3D, GltfCharacter3D } from '../studio/character'
import type { PbrGeometry, PbrMesh, PbrMorphTarget, PbrSkin } from '../studio/light'
import type { GltfInput } from './gltf'
import type { Animation } from './gltfAnimation'
import type { GltfPbrSceneOptions } from './gltfPbr'
import type { Skin } from './gltfSkin'
import { createGltfCharacter3D } from '../studio/character'
import { animatedTranslations } from './adaptiveBounds'
import { check, gltfSource, integer } from './gltf'
import { flatNormals, openPbrScene, readPbrScene } from './gltfPbr'
import { transform } from './gltfScene'
import { influences, readBinds } from './gltfSkin'
import { multiplyLeft } from './matrices'

type Attributes = Omit<PbrSkin, 'matrices'>

interface Joint {
  bind: Float32Array
  world: Float32Array
  matrix: Float32Array
}

interface Translation {
  part: PbrMesh
  world: Float32Array
}

// 展开面法线或大索引时，按与位置完全相同的顺序拆分两组影响。两组共用一次归一化。
function skinAttributes(input: GltfInput, attributes: Record<string, number>, jointCount: number, expanded?: Uint16Array | Uint32Array): Attributes {
  const count = input.doc.accessors[attributes.POSITION!]!.count
  const { width, slots, factors } = influences(input, attributes, count, jointCount)
  if (!expanded && width === 4) {
    return { joints: new Float32Array(slots), weights: factors }
  }
  const length = (expanded?.length ?? count) * 4
  const joints = new Float32Array(length)
  const weights = new Float32Array(length)
  const joints1 = width === 8 ? new Float32Array(length) : undefined
  const weights1 = width === 8 ? new Float32Array(length) : undefined
  for (let i = 0; i < length; i += 4) {
    const start = (expanded ? expanded[i / 4]! : i / 4) * width
    for (let k = 0; k < 4; k++) {
      joints[i + k] = slots[start + k]!
      weights[i + k] = factors[start + k]!
      if (joints1 && weights1) {
        joints1[i + k] = slots[start + k + 4]!
        weights1[i + k] = factors[start + k + 4]!
      }
    }
  }
  return { joints, weights, joints1, weights1 }
}

// 直接按最终顶点顺序读取，不为大索引或平面法线另存一套未展开的增量。
function morphTargets(input: GltfInput, mesh: number, primitive: number, geometry: PbrGeometry, budget: { remaining: number }, expanded?: Uint16Array | Uint32Array) {
  const { attributes, targets } = input.doc.meshes[mesh]!.primitives[primitive]!
  const count = input.doc.accessors[attributes.POSITION!]!.count
  function delta(index?: number) {
    if (index === undefined) {
      return
    }
    const length = (expanded?.length ?? count) * 3
    budget.remaining -= length
    check(budget.remaining >= 0, 'PBR morph budget')
    const source = input.accessor(index, 'VEC3', 'float')
    check(source.count === count, 'PBR morph attribute count')
    const out = new Float32Array(length)
    for (let i = 0; i < length; i += 3) {
      const vertex = expanded ? expanded[i / 3]! : i / 3
      out[i] = source.read(vertex, 0)
      out[i + 1] = source.read(vertex, 1)
      out[i + 2] = source.read(vertex, 2)
    }
    return out
  }
  return targets!.map((target) => {
    check(target && (target.POSITION !== undefined || target.NORMAL !== undefined)
      && Object.keys(target).every(key => key === 'POSITION' || key === 'NORMAL')
      && (target.NORMAL === undefined || attributes.NORMAL !== undefined), 'PBR morph target')
    const positions = delta(target.POSITION)
    let normals = delta(target.NORMAL)
    if (attributes.NORMAL === undefined && positions) {
      // glTF 平面着色：以展开后的每个三角形为准，传给 GPU 的是相对基姿的增量。
      budget.remaining -= positions.length
      check(budget.remaining >= 0, 'PBR morph budget')
      normals = new Float32Array(positions.length)
      for (let i = 0; i < positions.length; i++) {
        normals[i] = geometry.positions[i]! + positions[i]!
      }
      flatNormals(normals, normals)
      for (let i = 0; i < positions.length; i++) {
        normals[i] = normals[i]! - geometry.normals[i]!
      }
    }
    return { positions, normals }
  })
}

function updatePalette(joints: Joint[]) {
  for (const { bind, world, matrix } of joints) {
    matrix.set(bind)
    multiplyLeft(matrix, world)
    check(matrix.every(Number.isFinite), 'skin matrix')
  }
}

// 采样不保留装载阶段的绑定回调和临时索引。
function playback(sample: GltfCharacter3D['sample'], joints: Joint[], translations: Translation[], meshes: PbrMesh[]) {
  return (layers: readonly CharacterLayer3D[]) => {
    sample(layers)
    updatePalette(joints)
    for (const { part, world } of translations) {
      part.position[0] = world[12]!
      part.position[1] = world[13]!
      part.position[2] = world[14]!
    }
    return meshes
  }
}

/**
 * 加载 glTF 2.0 / GLB 角色。蒙皮矩阵为关节世界矩阵乘逆绑定矩阵；网格 TRS 留给调用方整体摆放。
 * 图元共享材质、贴图和静态顶点；同一 skin 只更新一份调色板。支持四或八个影响以及 POSITION / NORMAL 形变。
 */
export async function loadGltfPbrCharacter(source: unknown, options: GltfPbrSceneOptions & CharacterOptions3D = {}) {
  const scene = openPbrScene(source, options, true)
  const { input, nodes } = scene
  const doc = scene.doc as typeof scene.doc & { skins?: Skin[], animations?: Animation[] }
  // 角色轨道和几何必须复用同一次打开的 GLB、外部缓冲和按需解压缓存。
  const { nodes: poses, clips, sample } = createGltfCharacter3D({ [gltfSource]: () => input }, options)
  const active = new Set<number>()
  for (const node of nodes) {
    active.add(node.index)
  }
  const joints: Joint[] = []
  const palettes = new Map<number, Float32Array>()
  const limits = new Map<number, number>()
  const identity = transform({})
  // 父节点的运动传播到挂件：0 静态，1 仅平移，2 线性部分也会变化。
  const motion = new Uint8Array(poses.length)
  for (const clip of doc.animations ?? []) {
    for (const { target } of clip.channels) {
      if (target.path !== 'weights') {
        motion[target.node] = Math.max(motion[target.node]!, target.path === 'translation' ? 1 : 2)
      }
    }
  }
  for (const node of nodes) {
    const { index, parent } = node
    const { mesh, skin } = doc.nodes![index]!
    if (parent !== null) {
      motion[index] = Math.max(motion[index]!, motion[parent]!)
    }
    if (skin === undefined) {
      // 形变必须在节点线性变换之前完成，不能把父级缩放或剪切烘进基准顶点。
      if (motion[index] === 2 || poses[index]!.weights.length) {
        node.worldMatrix = identity
      }
      continue
    }
    const spec = doc.skins?.[skin]
    check(mesh !== undefined && integer(skin) && spec && Array.isArray(spec.joints), 'skin')
    node.worldMatrix = identity
    // 同一网格可绑定不同骨架，所有索引都必须落在最短的调色板内。
    const count = spec.joints.length
    limits.set(mesh, Math.min(limits.get(mesh) ?? count, count))
    if (!palettes.has(skin)) {
      check(count <= 256 && joints.length + count <= 65536, 'PBR skin joint budget')
      check(spec.skeleton === undefined || active.has(spec.skeleton), 'skeleton outside scene')
      const binds = readBinds(input, spec)
      const matrices = new Float32Array(16 * count)
      for (const [i, id] of spec.joints.entries()) {
        check(active.has(id), 'joint outside scene')
        joints.push({ bind: binds[i]!, world: poses[id]!.worldMatrix, matrix: matrices.subarray(i * 16, i * 16 + 16) })
      }
      palettes.set(skin, matrices)
    }
  }
  updatePalette(joints)
  const influencesByShape = new Map<PbrGeometry, Attributes>()
  const rigidByShape = new Map<PbrGeometry, Attributes>()
  const translations: Translation[] = []
  const targetsByShape = new Map<PbrGeometry, PbrMorphTarget[]>()
  const budget = { remaining: 12_000_000 }
  const { meshes, release } = await readPbrScene(scene, options, (part, index, primitive, expanded) => {
    const { mesh, skin } = doc.nodes![index]!
    const { geometry } = part
    const { worldMatrix: world, weights } = poses[index]!
    if (weights.length) {
      let targets = targetsByShape.get(geometry)
      if (!targets) {
        targets = morphTargets(input, mesh!, primitive, geometry, budget, expanded)
        targetsByShape.set(geometry, targets)
      }
      part.morph = { targets, weights }
    }
    if (skin !== undefined) {
      let data = influencesByShape.get(geometry)
      if (!data) {
        const { attributes } = doc.meshes[mesh!]!.primitives[primitive]!
        data = skinAttributes(input, attributes, limits.get(mesh!)!, expanded)
        influencesByShape.set(geometry, data)
      }
      part.skin = { ...data, matrices: palettes.get(skin)! }
    }
    else if (motion[index] === 2 || weights.length) {
      // 旋转或缩放的刚性挂件直接借用节点矩阵，避免分解带父级剪切的世界变换。
      let data = rigidByShape.get(geometry)
      if (!data) {
        const weights = new Float32Array(geometry.positions.length / 3 * 4)
        for (let i = 0; i < weights.length; i += 4) {
          weights[i] = 1
        }
        data = { joints: new Float32Array(weights.length), weights }
        rigidByShape.set(geometry, data)
      }
      part.skin = { ...data, matrices: world }
    }
    else if (motion[index] === 1) {
      animatedTranslations.add(part)
      translations.push({ part, world })
    }
  })
  return {
    meshes,
    clips,
    release,
    /** 按片段绝对时间合成并原地更新，返回同一组网格。空数组恢复绑定姿态。 */
    sample: playback(sample, joints, translations, meshes),
  }
}
