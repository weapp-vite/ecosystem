import type { GltfInput, GltfSource } from '../../3d/gltf'
import type { SceneSpec } from '../../3d/gltfScene'
import type { AnimationInput, MorphBinder } from '../../3d/gltfSkin'
import { check, gltfSource, integer, openGltf } from '../../3d/gltf'
import { faceNormals } from '../../3d/material'
import { createMorphTargets3D } from '../motion'

export function initialWeights(input: GltfInput, mesh: number | undefined, weights: number[] | undefined, budget: number) {
  const spec = mesh === undefined ? undefined : input.doc.meshes?.[mesh]
  check(mesh === undefined || (integer(mesh) && spec?.primitives?.length), 'node mesh')
  const count = spec?.primitives[0]?.targets?.length ?? 0
  check(integer(count) && count <= budget && (!spec || spec.primitives.every(p => p.targets === undefined
    ? !count
    : Array.isArray(p.targets) && count && p.targets.length === count)), 'morph target count')
  for (const initial of [weights, spec?.weights]) {
    check(initial === undefined || (Array.isArray(initial) && initial.length === count && initial.every(Number.isFinite)), 'morph weights')
  }
  return (weights ?? spec?.weights)?.slice() ?? Array.from<number>({ length: count }).fill(0)
}

/** 以 glTF 原始顶点顺序输出局部空间属性，下游沿用原图元索引。 */
export function bindMorph(input: GltfInput, mesh: number, primitive: number, weights: number[], budget = { remaining: 12_000_000 }) {
  const part = input.doc.meshes[mesh]!.primitives[primitive]
  check(integer(primitive) && part?.targets?.length && weights.length, 'morph primitive')
  let count = 0
  function attribute(index: number | undefined) {
    if (index === undefined) {
      return
    }
    const src = input.accessor(index, 'VEC3', 'float')
    count ||= src.count
    budget.remaining -= count * 3
    check(src.count === count && budget.remaining >= 0, 'morph attribute size')
    const out = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < 3; j++) {
        out[i * 3 + j] = src.read(i, j)
      }
    }
    return out
  }
  const positions = attribute(part.attributes.POSITION)
  check(positions, 'morph positions')
  const sample = createMorphTargets3D({
    positions,
    normals: attribute(part.attributes.NORMAL),
  }, part.targets.map(target => ({ positions: attribute(target.POSITION), normals: attribute(target.NORMAL) })))
  return () => sample(weights)
}

function morphBinder(input: GltfInput): MorphBinder {
  const doc = input.doc as GltfInput['doc'] & SceneSpec
  // 每次构建场景独立计费，auto 回退时不复用上一次上传的网格或权重。
  const budget = { remaining: 12_000_000 }
  return (node, index, part, indices, gpu, material) => {
    const spec = doc.nodes![node.index]!
    const mesh = spec.mesh!
    const weights = node.weights ??= initialWeights(input, mesh, spec.weights, budget.remaining)
    if (!weights.length) {
      return
    }
    const sample = bindMorph(input, mesh, index, weights, budget)
    const local = sample()
    const last = Float64Array.from(weights)
    const dynamic = gpu ? { dirty: false } : undefined
    const { vertices, normals } = part
    const count = vertices.length / 6
    const offsets = gpu && indices ? new Uint32Array(count) : undefined
    if (offsets) {
      for (let i = 0; i < count; i++) {
        offsets[i] = indices!.read(i) * 3
      }
    }
    const flat = gpu && !normals && material?.prepareNormals ? new Float32Array(count * 3) : undefined
    if (flat) {
      part.normals = flat
    }
    function expand() {
      for (let i = 0; i < count; i++) {
        const p = offsets ? offsets[i]! : i * 3
        for (let k = 0; k < 3; k++) {
          vertices[i * 6 + k] = local.positions[p + k]!
          if (normals) {
            normals[i * 3 + k] = local.normals![p + k]!
          }
        }
      }
      if (flat) {
        faceNormals(vertices, count, flat)
      }
    }
    if (gpu) {
      expand()
    }
    // 采样器原地更新 local；GPU 只在权重变化时重传顶点和法线。
    function update() {
      for (let i = 0; i < weights.length; i++) {
        if (weights[i] !== last[i]) {
          sample()
          last.set(weights)
          if (dynamic) {
            expand()
            dynamic.dirty = true
          }
          return
        }
      }
    }
    return { ...local, update, dynamic }
  }
}

/**
 * 为 loadGltfAnimation 启用 glTF 形变。各节点独立采样权重，先在局部空间混合位置和法线，
 * 再应用节点变换或蒙皮。GPU 模式仍由 CPU 预混形变，关节变换在 GPU 执行。
 */
export function withGltfMorphs(source: unknown): object {
  return {
    [gltfSource](...args): AnimationInput {
      const input = openGltf(source, ...args)
      return { ...input, morphs: () => morphBinder(input) }
    },
  } satisfies GltfSource
}
