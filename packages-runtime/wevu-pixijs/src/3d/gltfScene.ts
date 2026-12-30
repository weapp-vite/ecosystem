import type { Image2D } from '../2d'
import type { GltfMeshOptions } from './gltf'
import type { Material3D } from './material'
import type { Mesh3D, Renderer3D } from './types'
import { check, integer, openGltf, readPrimitive } from './gltf'
import { createMaterial3D } from './material'
import { multiplyLeft } from './matrices'

export interface NodeSpec {
  name?: string
  mesh?: number
  children?: number[]
  matrix?: number[]
  translation?: number[]
  rotation?: number[]
  scale?: number[]
  weights?: number[]
  skin?: number
}

export interface GltfMaterial {
  name?: string
  pbrMetallicRoughness?: {
    baseColorFactor?: number[]
    baseColorTexture?: { index: number, texCoord?: number }
    metallicRoughnessTexture?: { index: number, texCoord?: number }
    metallicFactor?: number
    roughnessFactor?: number
  }
  normalTexture?: { index: number, texCoord?: number, scale?: number }
  emissiveFactor?: number[]
  emissiveTexture?: { index: number, texCoord?: number }
  occlusionTexture?: { index: number, texCoord?: number, strength?: number }
  alphaMode?: 'OPAQUE' | 'MASK' | 'BLEND'
  alphaCutoff?: number
  doubleSided?: boolean
}

export interface SceneSpec {
  scene?: number
  scenes?: { nodes?: number[], name?: string }[]
  nodes?: NodeSpec[]
  materials?: GltfMaterial[]
  textures?: { source?: number, sampler?: number }[]
  samplers?: { wrapS?: number, wrapT?: number, minFilter?: number, magFilter?: number }[]
  images?: { uri?: string, bufferView?: number, mimeType?: string }[]
}

export type GltfImageSource = { uri: string } | { bytes: Uint8Array, mimeType: string }

export function imageSource(input: ReturnType<typeof openGltf>, spec: NonNullable<SceneSpec['images']>[number]): GltfImageSource {
  if (spec.uri !== undefined) {
    check(typeof spec.uri === 'string' && spec.uri && spec.bufferView === undefined, 'image URI')
    return { uri: spec.uri }
  }
  check(spec.bufferView !== undefined && (spec.mimeType === 'image/png' || spec.mimeType === 'image/jpeg'), 'image buffer')
  const view = input.bufferView(spec.bufferView)
  return { bytes: new Uint8Array(view.buffer, view.byteOffset, view.byteLength), mimeType: spec.mimeType }
}

export interface GltfSceneOptions extends Pick<GltfMeshOptions, 'resolveBuffer'> {
  scene?: number
  /** 图片归调用方所有；URI 由宿主解析，GLB 内嵌图片为原始文件字节。 */
  resolveImage?: (source: GltfImageSource, index: number) => Image2D | Promise<Image2D>
  /** 每种材质调用一次，未指定时按基础色绘制。 */
  material?: (spec: GltfMaterial, index: number | undefined) => Material3D | undefined
}

export interface GltfNode {
  index: number
  name?: string
  parent: number | null
  worldMatrix: Float32Array
  meshes: Mesh3D[]
}

const origin = [0, 0, 0]
const unitScale = [1, 1, 1]
const identity = [0, 0, 0, 1]

function vector(v: number[] | undefined, length: number, fallback?: number[]) {
  if (v == null && fallback) {
    return fallback
  }
  check(Array.isArray(v) && v.length === length && v.every(Number.isFinite), 'transform')
  return v
}

export function transform(n: NodeSpec, out: Float32Array = new Float32Array(16)) {
  if (n.matrix !== undefined) {
    check(!n.translation && !n.rotation && !n.scale, 'matrix with TRS')
    const m = vector(n.matrix, 16)
    check(!m[3] && !m[7] && !m[11] && m[15] === 1, 'affine matrix')
    out.set(m)
    return out
  }
  const t = vector(n.translation, 3, origin)
  const s = vector(n.scale, 3, unitScale)
  const q = vector(n.rotation, 4, identity)
  const norm = Math.hypot(...q)
  check(norm > 0 && Number.isFinite(norm), 'quaternion')
  const x = q[0]! / norm
  const y = q[1]! / norm
  const z = q[2]! / norm
  const w = q[3]! / norm
  out[0] = (1 - 2 * (y * y + z * z)) * s[0]!
  out[1] = 2 * (x * y + z * w) * s[0]!
  out[2] = 2 * (x * z - y * w) * s[0]!
  out[3] = 0
  out[4] = 2 * (x * y - z * w) * s[1]!
  out[5] = (1 - 2 * (x * x + z * z)) * s[1]!
  out[6] = 2 * (y * z + x * w) * s[1]!
  out[7] = 0
  out[8] = 2 * (x * z + y * w) * s[2]!
  out[9] = 2 * (y * z - x * w) * s[2]!
  out[10] = (1 - 2 * (x * x + y * y)) * s[2]!
  out[11] = 0
  out[12] = t[0]!
  out[13] = t[1]!
  out[14] = t[2]!
  out[15] = 1
  return out
}

export function hierarchy(doc: SceneSpec, scene: number, animated: boolean) {
  const roots = doc.scenes?.[scene]
  check(integer(scene) && roots, 'scene')
  const nodes: GltfNode[] = []
  const seen = new Set<number>()
  function visit(index: number, parent: GltfNode | undefined, depth: number) {
    const spec = doc.nodes?.[index]
    check(integer(index) && spec && !seen.has(index) && depth < 256 && seen.size < 65536, 'node hierarchy')
    check(animated || spec.skin === undefined, 'skin')
    seen.add(index)
    const worldMatrix = transform(spec)
    if (parent) {
      multiplyLeft(worldMatrix, parent.worldMatrix)
    }
    check(worldMatrix.every(Number.isFinite), 'world matrix')
    const node: GltfNode = { index, name: spec.name, worldMatrix, parent: parent ? parent.index : null, meshes: [] }
    nodes.push(node)
    if (spec.children) {
      for (const child of spec.children) {
        visit(child, node, depth + 1)
      }
    }
  }
  for (const root of roots.nodes ?? []) {
    visit(root, undefined, 0)
  }
  return nodes
}

function flip(data: Float32Array, stride: number) {
  for (let i = stride; i < data.length; i += stride * 3) {
    for (let k = i; k < i + stride; k++) {
      const value = data[k]!
      data[k] = data[k + stride]!
      data[k + stride] = value
    }
  }
}

// 余子式矩阵除以行列式即法线矩阵；归一化时只需保留行列式的符号。
export function normalBasis(m: Float32Array, co: Float64Array) {
  for (let k = 0; k < 3; k++) {
    const a = (k + 1) % 3 * 4
    const b = (k + 2) % 3 * 4
    for (let j = 0; j < 3; j++) {
      const u = (j + 1) % 3
      const v = (j + 2) % 3
      co[k * 3 + j] = m[a + u]! * m[b + v]! - m[a + v]! * m[b + u]!
    }
  }
  const det = m[0]! * co[0]! + m[1]! * co[1]! + m[2]! * co[2]!
  check(det !== 0, 'singular transform')
  return det
}

function bake(m: Float32Array, part: ReturnType<typeof readPrimitive>) {
  const { vertices, normals, uvs } = part
  const co = new Float64Array(9)
  const det = normalBasis(m, co)
  for (let i = 0; i < vertices.length; i += 6) {
    const x = vertices[i]!
    const y = vertices[i + 1]!
    const z = vertices[i + 2]!
    for (let j = 0; j < 3; j++) {
      vertices[i + j] = x * m[j]! + y * m[4 + j]! + z * m[8 + j]!
      check(Number.isFinite(vertices[i + j]), 'world position')
    }
    if (normals) {
      const k = i / 2
      const a = normals[k]!
      const b = normals[k + 1]!
      const c = normals[k + 2]!
      const nx = a * co[0]! + b * co[3]! + c * co[6]!
      const ny = a * co[1]! + b * co[4]! + c * co[7]!
      const nz = a * co[2]! + b * co[5]! + c * co[8]!
      const length = Math.hypot(nx, ny, nz) * Math.sign(det)
      check(length !== 0, 'normal')
      normals[k] = nx / length
      normals[k + 1] = ny / length
      normals[k + 2] = nz / length
    }
  }
  if (det < 0) {
    flip(vertices, 6)
    if (normals) {
      flip(normals, 3)
    }
    if (uvs) {
      flip(uvs, 2)
    }
  }
}

export async function buildScene(
  renderer: Pick<Renderer3D, 'createMesh'>,
  input: ReturnType<typeof openGltf>,
  options: GltfSceneOptions,
  bind?: (node: GltfNode, primitive: number, part: ReturnType<typeof readPrimitive>, material?: Material3D) => { dynamic?: { dirty: boolean }, material?: Material3D },
) {
  const doc = input.doc as typeof input.doc & SceneSpec
  const scene = options.scene ?? doc.scene ?? 0
  const nodes = hierarchy(doc, scene, !!bind)
  const images = new Map<number, Image2D>()
  const materials = new Map<number | undefined, Material3D | undefined>()
  const meshes: Mesh3D[] = []
  let remaining = 1_000_000
  let disposed = false
  function dispose() {
    if (!disposed) {
      disposed = true
      for (const mesh of meshes) {
        mesh.dispose()
      }
    }
  }
  async function image(index: number) {
    const id = doc.textures?.[index]?.source
    check(integer(index) && id !== undefined && integer(id), 'texture')
    const cached = images.get(id)
    if (cached) {
      return cached
    }
    const spec = doc.images?.[id]
    check(spec && options.resolveImage, 'image resolver')
    const resolved = await options.resolveImage(imageSource(input, spec), id)
    check(resolved?.width > 0 && resolved.height > 0, 'decoded image')
    images.set(id, resolved)
    return resolved
  }
  try {
    for (const node of nodes) {
      const mesh = doc.nodes![node.index]!.mesh
      if (mesh === undefined) {
        continue
      }
      const primitives = doc.meshes?.[mesh]?.primitives
      check(integer(mesh) && primitives?.length, 'mesh')
      for (const [primitive, spec] of primitives.entries()) {
        const id = spec.material
        const mat = id === undefined ? {} : doc.materials?.[id]
        check(mat && (id === undefined || integer(id)), 'material')
        const pbr = mat.pbrMetallicRoughness
        const color = pbr?.baseColorFactor ?? [1, 1, 1, 1]
        check(color.length === 4 && color.every(v => v >= 0 && v <= 1 && Number.isFinite(v)), 'base color')
        const part = readPrimitive(input, { mesh, primitive, tint: [color[0]!, color[1]!, color[2]!] }, remaining)
        remaining -= part.vertices.length / 6
        const mode = mat.alphaMode ?? 'OPAQUE'
        check(mode === 'OPAQUE' || mode === 'BLEND' || mode === 'MASK', 'alpha mode')
        let alpha = color[3]!
        const colorIndex = spec.attributes.COLOR_0
        if (colorIndex !== undefined) {
          const rgba = doc.accessors[colorIndex]?.type === 'VEC4'
          const colors = input.accessor(colorIndex, rgba ? 'VEC4' : 'COLOR')
          check(colors.count === doc.accessors[spec.attributes.POSITION!]!.count, 'color count')
          const indices = spec.indices === undefined ? undefined : input.accessor(spec.indices, 'SCALAR')
          for (let i = 0; i < part.vertices.length / 6; i++) {
            const j = indices ? indices.read(i) : i
            for (let k = 0; k < 3; k++) {
              const p = i * 6 + 3 + k
              part.vertices[p] = part.vertices[p]! * colors.read(j, k)
            }
            if (rgba && mode !== 'OPAQUE') {
              const value = color[3]! * colors.read(j, 3)
              check(!i || value === alpha, 'varying vertex alpha')
              alpha = value
            }
          }
        }
        if (!bind) {
          bake(node.worldMatrix, part)
        }
        const map = pbr?.baseColorTexture
        check(!map || (part.uvs && !map.texCoord), 'texture coordinates')
        const texture = map && (input.texture?.(map.index) ?? await image(map.index))
        const cutoff = mat.alphaCutoff ?? 0.5
        check(Number.isFinite(cutoff) && cutoff >= 0, 'alpha cutoff')
        if (!materials.has(id)) {
          let material = options.material?.(mat, id)
          if (texture && mode === 'BLEND' && !material?.shader.textureAlpha) {
            material = createMaterial3D({ ...material?.shader, textureAlpha: true }, material?.uniforms)
          }
          materials.set(id, material)
        }
        const setup = {
          material: materials.get(id),
          ...bind?.(node, primitive, part, materials.get(id)),
          normals: part.normals,
          alpha: mode === 'BLEND' ? alpha : mode === 'MASK' && alpha < cutoff ? 0 : 1,
        }
        const handle = renderer.createMesh(part.vertices, part.uvs
          ? { ...setup, uvs: part.uvs, texture, alphaCutoff: mode === 'MASK' && alpha >= cutoff && alpha > 0 ? cutoff / alpha : 0 }
          : setup)
        meshes.push(handle)
        node.meshes.push(handle)
        handle.transparent = mode === 'BLEND'
        handle.position[0] = node.worldMatrix[12]!
        handle.position[1] = node.worldMatrix[13]!
        handle.position[2] = node.worldMatrix[14]!
      }
    }
    return { scene, nodes, meshes, dispose }
  }
  catch (error) {
    dispose()
    throw error
  }
}

/** 加载 glTF 2.0 静态场景。节点平移保留在网格上，线性变换烘焙到顶点和法线。 */
export async function loadGltfScene(renderer: Pick<Renderer3D, 'createMesh'>, source: unknown, options: GltfSceneOptions = {}) {
  return buildScene(renderer, openGltf(source, options), options)
}
