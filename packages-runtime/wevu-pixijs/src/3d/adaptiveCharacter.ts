import type { CharacterLayer3D, CharacterOptions3D } from '../studio/character'
import type { PbrGeometry, PbrMesh, PbrRenderer, PbrSkin } from '../studio/light'
import type { AdvancedPbrRenderer } from '../studio/light/advanced'
import type { GltfPbrSceneOptions } from './gltfPbr'
import { computePbrTangents } from '../studio/light/geometry'
import { check } from './gltf'
import { loadGltfPbrCharacter } from './gltfPbrCharacter'

type Limits = Pick<AdvancedPbrRenderer, 'jointLimit' | 'morphLimit' | 'influenceLimit'>

interface PoseInput {
  current: Float32Array | number[]
  previous: Float32Array | number[]
  changed: boolean
}

interface Stream {
  base: PbrGeometry
  skin: PbrSkin
  morph?: PbrMesh['morph']
  palette: PoseInput
  weights?: PoseInput
  tangents?: Float32Array
  output: PbrGeometry
}

// 只合成仿射矩阵前三行，按列紧密排列。两组影响一起归一，不能分别求逆转置后再混合法线。
function blend(m: Float64Array, { matrices, joints, weights, joints1, weights1 }: PbrSkin, offset: number) {
  m.fill(0)
  let total = 0
  const count = joints1 ? 8 : 4
  for (let k = 0; k < count; k++) {
    const i = offset + (k & 3)
    const w = (k < 4 ? weights : weights1!)[i]!
    if (!w) {
      continue
    }
    total += w
    let j = (k < 4 ? joints : joints1!)[i]! * 16
    for (let c = 0; c < 12; c += 3, j += 4) {
      m[c] += matrices[j]! * w
      m[c + 1] += matrices[j + 1]! * w
      m[c + 2] += matrices[j + 2]! * w
    }
  }
  return 1 / total
}

function deform({ base, skin, morph, tangents, output }: Stream, m: Float64Array) {
  const { positions, normals } = output
  for (let p = 0, i = 0; p < positions.length; p += 3, i += 4) {
    let x = base.positions[p]!
    let y = base.positions[p + 1]!
    let z = base.positions[p + 2]!
    let a = base.normals[p]!
    let b = base.normals[p + 1]!
    let c = base.normals[p + 2]!
    if (morph) {
      for (let k = 0; k < morph.targets.length; k++) {
        const w = morph.weights[k]!
        if (!w) {
          continue
        }
        const target = morph.targets[k]!
        if (target.positions) {
          x += target.positions[p]! * w
          y += target.positions[p + 1]! * w
          z += target.positions[p + 2]! * w
        }
        if (target.normals) {
          a += target.normals[p]! * w
          b += target.normals[p + 1]! * w
          c += target.normals[p + 2]! * w
        }
      }
    }
    const scale = blend(m, skin, i)
    let det = 0
    for (let k = 0; k < 3; k++) {
      positions[p + k] = (m[k]! * x + m[k + 3]! * y + m[k + 6]! * z + m[k + 9]!) * scale
      const u = (k + 1) % 3
      const v = (k + 2) % 3
      const co = m[u + 3]! * m[v + 6]! - m[v + 3]! * m[u + 6]!
      det += m[k]! * co
      normals[p + k] = co * a + (m[u + 6]! * m[v]! - m[v + 6]! * m[u]!) * b + (m[u]! * m[v + 3]! - m[v]! * m[u + 3]!) * c
      if (tangents) {
        output.tangents![i + k] = (m[k]! * tangents[i]! + m[k + 3]! * tangents[i + 1]! + m[k + 6]! * tangents[i + 2]!) * scale
      }
    }
    const sign = Math.sign(det)
    if (!sign) {
      // 与高级着色器一致，关节混合退化时保留形变法线。
      normals[p] = a
      normals[p + 1] = b
      normals[p + 2] = c
    }
    const s = (sign || 1) / (Math.hypot(normals[p]!, normals[p + 1]!, normals[p + 2]!) || 1)
    normals[p] *= s
    normals[p + 1] *= s
    normals[p + 2] *= s
    if (tangents) {
      output.tangents![i + 3] = tangents[i + 3]! * sign
    }
  }
  output.dynamicVersion = output.dynamicVersion! + 1
}

/**
 * 按高级 PBR 渲染器的三个设备上限逐图元选择动画路径。任一超限时，整条形变和蒙皮链在 CPU 上执行。
 * 返回的网格可直接交给渲染器或几何 LOD。采样复用输出，不改原始属性；切换设备时应按新上限重新加载。
 */
export async function loadAdaptiveGltfPbrCharacter(source: unknown, limits: Limits, options: GltfPbrSceneOptions & CharacterOptions3D = {}) {
  const character = await loadGltfPbrCharacter(source, options)
  const { meshes, clips } = character
  const streams: Stream[] = []
  const shared = new Map<Float32Array, Map<PbrGeometry, PbrGeometry>>()
  const inputs = new Map<Float32Array | number[], PoseInput>()
  function watch(current: Float32Array | number[]) {
    let input = inputs.get(current)
    if (!input) {
      input = { current, previous: current.slice(), changed: true }
      inputs.set(current, input)
    }
    return input
  }
  let cpuMeshes = 0
  let remaining = 1_000_000
  for (const mesh of meshes) {
    const { skin, morph, geometry: base, material } = mesh
    // 带形变的非蒙皮节点也已由加载器绑定单关节世界矩阵。
    if (!skin || (skin.matrices.length <= limits.jointLimit * 16 && (!skin.joints1 || limits.influenceLimit === 8)
      && (!morph || morph.targets.length <= limits.morphLimit))) {
      continue
    }
    cpuMeshes++
    mesh.skin = undefined
    mesh.morph = undefined
    // 共享调色板的实例可复用同一输出；节点形变权重相互独立，不能仅按几何合并。
    let shapes = shared.get(skin.matrices)
    if (!morph) {
      const previous = shapes?.get(base)
      if (previous) {
        mesh.geometry = previous
        continue
      }
      if (!shapes) {
        shapes = new Map()
        shared.set(skin.matrices, shapes)
      }
    }
    remaining -= base.positions.length / 3
    check(remaining >= 0, 'PBR CPU vertex budget')
    const tangents = base.tangents ?? (material.normalMap || material.clearcoatNormalMap ? computePbrTangents(base) : undefined)
    const output = {
      ...base,
      positions: new Float32Array(base.positions.length),
      normals: new Float32Array(base.normals.length),
      tangents: tangents && new Float32Array(tangents.length),
      dynamicVersion: 0,
    }
    streams.push({ base, skin, morph, tangents, output, palette: watch(skin.matrices), weights: morph && watch(morph.weights) })
    if (!morph) {
      shapes!.set(base, output)
    }
    mesh.geometry = output
  }
  if (!cpuMeshes) {
    return { ...character, cpuMeshes }
  }
  const matrix = new Float64Array(12)
  const visible = new Set(meshes.map(mesh => mesh.geometry))
  function update() {
    for (const stream of streams) {
      if (stream.palette.changed || stream.weights?.changed) {
        deform(stream, matrix)
      }
    }
    return meshes
  }
  update()
  return {
    meshes,
    clips,
    /** 在 CPU 上求值的图元实例数。 */
    cpuMeshes,
    sample(layers: readonly CharacterLayer3D[]) {
      character.sample(layers)
      // 多个图元共用调色板或节点权重。仅比较一次，停帧和静态挂件不触发逐顶点计算或 VBO 写入。
      for (const input of inputs.values()) {
        const { current, previous } = input
        input.changed = false
        for (let i = 0; i < current.length; i++) {
          if (current[i] !== previous[i]) {
            previous[i] = current[i]!
            input.changed = true
          }
        }
      }
      return update()
    },
    /** 仅回收加载时提供给渲染器的几何和贴图，不释放后续替换的外部资源。 */
    release(renderer: Pick<PbrRenderer, 'release'>) {
      character.release({
        release(entry) {
          if (!('positions' in entry) || visible.has(entry)) {
            renderer.release(entry)
          }
        },
      })
      for (const stream of streams) {
        renderer.release(stream.output)
      }
    },
  }
}
