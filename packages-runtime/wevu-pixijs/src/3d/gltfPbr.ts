import type { PbrGeometry, PbrMaterial, PbrMesh, PbrRenderer, PbrTexture } from '../studio/light'
import type { GltfInput } from './gltf'
import type { GltfImageSource, GltfMaterial, GltfNode, GltfSceneOptions, SceneSpec } from './gltfScene'
import { readIndexedPrimitive, readStudioAttribute } from '../studio/assets/mesh'
import { createPbrMesh } from '../studio/light'
import { checkSampler } from '../studio/light/sampler'
import { check, integer, openGltf } from './gltf'
import { hierarchy, imageSource, normalBasis } from './gltfScene'

export interface GltfPbrSceneOptions extends Pick<GltfSceneOptions, 'scene' | 'resolveBuffer'> {
  /** 普通图像由宿主解码为未预乘 RGBA8，首行对应 v=0。KTX2 可通过 withKtx2Gltf 直接提供。 */
  resolveImage?: (source: GltfImageSource, index: number) => PbrTexture | Promise<PbrTexture>
}

interface MaterialSpec extends GltfMaterial {
  extensions?: {
    KHR_materials_clearcoat?: {
      clearcoatFactor?: number
      clearcoatRoughnessFactor?: number
      clearcoatTexture?: GltfMaterial['emissiveTexture']
      clearcoatRoughnessTexture?: GltfMaterial['emissiveTexture']
      clearcoatNormalTexture?: GltfMaterial['normalTexture']
    }
  }
}

const clearcoatExtension = 'KHR_materials_clearcoat'
type Indices = Uint16Array | Uint32Array

function factor(value: number) {
  return Number.isFinite(value) && value >= 0 && value <= 1
}

function expand(values: Float32Array, width: number, indices: Uint32Array | Uint16Array) {
  const out = new Float32Array(indices.length * width)
  let p = 0
  for (const index of indices) {
    for (let i = 0; i < width; i++) {
      out[p++] = values[index * width + i]!
    }
  }
  return out
}

// 缺法线或超过 16 位索引时，按最终面序直接读取，避免先生成一份未展开的颜色。
function vertexColors(input: GltfInput, index: number | undefined, vertices: number, indices?: Uint16Array | Uint32Array) {
  if (index === undefined) {
    return
  }
  const spec = input.doc.accessors[index]
  check(spec && (spec.normalized === undefined || typeof spec.normalized === 'boolean'), 'PBR color accessor')
  const rgba = spec.type === 'VEC4'
  const source = input.accessor(index, rgba ? 'VEC4' : 'COLOR')
  check(source.count === vertices, 'PBR color count')
  const width = rgba ? 4 : 3
  const count = indices?.length ?? vertices
  const colors = new Float32Array(count * width)
  let p = 0
  for (let i = 0; i < count; i++) {
    const vertex = indices ? indices[i]! : i
    for (let c = 0; c < width; c++) {
      const value = source.read(vertex, c)
      check(factor(value), 'PBR vertex color')
      colors[p++] = value
    }
  }
  return colors
}

// glTF 缺失 NORMAL 时使用面法线，不在折痕两侧共享顶点。
// 整个三角形先读后写，因此形变目标可用同一个缓冲存放临时坐标与最终法线。
export function flatNormals(p: Float32Array, normals: Float32Array = new Float32Array(p.length)) {
  for (let i = 0; i < p.length; i += 9) {
    const ax = p[i + 3]! - p[i]!
    const ay = p[i + 4]! - p[i + 1]!
    const az = p[i + 5]! - p[i + 2]!
    const bx = p[i + 6]! - p[i]!
    const by = p[i + 7]! - p[i + 1]!
    const bz = p[i + 8]! - p[i + 2]!
    const x = ay * bz - az * by
    const y = az * bx - ax * bz
    const z = ax * by - ay * bx
    const length = Math.hypot(x, y, z)
    check(length > 0, 'degenerate PBR triangle')
    for (let j = i; j < i + 9; j += 3) {
      normals[j] = x / length
      normals[j + 1] = y / length
      normals[j + 2] = z / length
    }
  }
  return normals
}

// 烘入节点线性部分（含父级剪切）；平移保留为 PbrMesh 的可编辑位置。
function geometry(input: GltfInput, mesh: number, primitive: number, matrix: Float32Array, budget: { vertices: number, indices: number }, expanded?: Map<PbrGeometry, Indices>): PbrGeometry {
  const spec = input.doc.meshes[mesh]!.primitives[primitive]!
  const { accessors } = input.doc
  const vertices = accessors?.[spec.attributes.POSITION!]?.count
  const elements = spec.indices === undefined ? vertices : accessors?.[spec.indices]?.count
  // 不同线性变换分别分配几何。先对访问器计费，不让稀少顶点掩盖巨大的重复索引。
  check(vertices !== undefined && integer(vertices) && elements !== undefined && integer(elements), 'PBR accessor count')
  const indexed = vertices <= 65536 && spec.attributes.NORMAL !== undefined
  budget.indices -= elements
  budget.vertices -= indexed ? vertices : Math.max(vertices, elements)
  check(budget.indices >= 0 && budget.vertices >= 0, 'PBR geometry budget')
  const { positions, normals, indices, uvs } = readIndexedPrimitive(input, { mesh, primitive })
  const tangent = spec.attributes.TANGENT
  const tangents = normals && tangent !== undefined
    ? readStudioAttribute(input.accessor(tangent, 'VEC4', 'float'), positions.length / 3, 4)
    : undefined
  const co = new Float64Array(9)
  const sign = Math.sign(normalBasis(matrix, co))
  function transform(data: Float32Array, stride: number, basis: Float32Array | Float64Array, width: number, direction: number) {
    for (let i = 0; i < data.length; i += stride) {
      const x = data[i]!
      const y = data[i + 1]!
      const z = data[i + 2]!
      for (let j = 0; j < 3; j++) {
        data[i + j] = x * basis[j]! + y * basis[width + j]! + z * basis[2 * width + j]!
        check(Number.isFinite(data[i + j]), 'PBR transform')
      }
      if (direction) {
        const length = direction * Math.hypot(data[i]!, data[i + 1]!, data[i + 2]!)
        check(length !== 0, 'PBR direction')
        for (let j = 0; j < 3; j++) {
          data[i + j] /= length
        }
      }
      if (stride === 4) {
        check(Math.abs(data[i + 3]!) === 1, 'tangent handedness')
        data[i + 3] *= sign
      }
    }
  }
  transform(positions, 3, matrix, 4, 0)
  if (normals) {
    transform(normals, 3, co, 3, sign)
  }
  if (tangents) {
    transform(tangents, 4, matrix, 4, 1)
  }
  if (sign < 0) {
    for (let i = 1; i < indices.length; i += 3) {
      const swap = indices[i]!
      indices[i] = indices[i + 1]!
      indices[i + 1] = swap
    }
  }
  const colors = vertexColors(input, spec.attributes.COLOR_0, vertices, indexed ? undefined : indices)
  if (normals && indices instanceof Uint16Array) {
    return { positions, normals, tangents, uvs, colors, indices }
  }
  const flat = expand(positions, 3, indices)
  const shape = {
    positions: flat,
    colors,
    normals: normals ? expand(normals, 3, indices) : flatNormals(flat),
    uvs: uvs && expand(uvs, 2, indices),
    tangents: tangents && expand(tangents, 4, indices),
  }
  if (spec.indices !== undefined) {
    expanded?.set(shape, indices)
  }
  return shape
}

interface PbrSceneInput {
  input: GltfInput
  doc: GltfInput['doc'] & SceneSpec
  nodes: GltfNode[]
}

export function openPbrScene(source: unknown, options: GltfPbrSceneOptions, animated: boolean): PbrSceneInput {
  const input = openGltf(source, options, [clearcoatExtension])
  const doc = input.doc as typeof input.doc & SceneSpec
  return { input, doc, nodes: hierarchy(doc, options.scene ?? doc.scene ?? 0, animated) }
}

// 返回值只持有已解码的资源，不因 release 闭包而延长原始二进制和解压缓存的寿命。
function loadedScene(meshes: PbrMesh[], textures: Map<number, PbrTexture>, parts: Map<string, PbrGeometry>) {
  const resources = new Set<PbrTexture | PbrGeometry>(textures.values())
  for (const shape of parts.values()) {
    resources.add(shape)
  }
  return {
    meshes,
    /** 释放指定渲染器中的原始资源缓存；不释放调用者后来替换的贴图。 */
    release(renderer: Pick<PbrRenderer, 'release'>) {
      for (const entry of resources) {
        renderer.release(entry)
      }
    },
  }
}

export async function readPbrScene(
  { input, doc, nodes }: PbrSceneInput,
  options: GltfPbrSceneOptions,
  bind?: (part: PbrMesh, node: number, primitive: number, expanded?: Indices) => void,
) {
  const expanded = bind && new Map<PbrGeometry, Indices>()
  const images = new Map<number, PbrTexture>()
  const textures = new Map<number, PbrTexture>()
  const views = new Map<Uint8Array, Map<string, PbrTexture>>()
  const materials = new Map<number | undefined, PbrMaterial>()
  const parts = new Map<string, PbrGeometry>()
  const meshes: PbrMesh[] = []
  const budget = { vertices: 1_000_000, indices: 6_000_000 }

  async function image(id: number | undefined) {
    check(id !== undefined && integer(id), 'PBR texture')
    const cached = images.get(id)
    if (cached) {
      return cached
    }
    const spec = doc.images?.[id]
    check(spec && options.resolveImage, 'PBR image resolver')
    const resolved = await options.resolveImage(imageSource(input, spec), id)
    images.set(id, resolved)
    return resolved
  }

  async function texture(info: { index: number, texCoord?: number }) {
    check(info && integer(info.index) && (info.texCoord === undefined || info.texCoord === 0), 'PBR texture coordinates')
    const index = info.index
    const cached = textures.get(index)
    if (cached) {
      return cached
    }
    const spec = doc.textures?.[index]
    check(spec, 'PBR texture')
    const id = spec.sampler
    const sampler = id === undefined ? {} : doc.samplers?.[id]
    check(sampler && (id === undefined || (integer(id) && Array.isArray(doc.samplers))), 'PBR texture sampler')
    checkSampler(sampler)
    const { wrapS = 10497, wrapT = 10497, minFilter = 9987, magFilter = 9729 } = sampler
    const decoded = input.texture?.(index)
    const data = decoded ?? await image(spec.source)
    check(data && integer(data.width) && integer(data.height) && data.width && data.height, 'PBR RGBA8 image')
    const { width, height } = data
    const pixels = 'pixels' in data ? data.pixels : decoded?.rgba
    check(pixels instanceof Uint8Array && pixels.byteLength === width * height * 4, 'PBR RGBA8 image')
    // 同一解码结果只共享像素。WebGL1 的采样状态属于纹理对象，不能由后一个材质覆盖。
    let variants = views.get(pixels)
    if (!variants) {
      variants = new Map()
      views.set(pixels, variants)
    }
    const key = `${width}:${height}:${wrapS}:${wrapT}:${minFilter}:${magFilter}`
    let map = variants.get(key)
    if (!map) {
      map = { width, height, pixels, sampler: { wrapS, wrapT, minFilter, magFilter } }
      variants.set(key, map)
    }
    textures.set(index, map)
    return map
  }

  async function material(index: number | undefined) {
    const spec: MaterialSpec | undefined = index === undefined ? {} : doc.materials?.[index]
    check(spec && (index === undefined || integer(index)), 'PBR material')
    const { alphaMode = 'OPAQUE', alphaCutoff = 0.5 } = spec
    check(alphaMode === 'OPAQUE' || alphaMode === 'MASK' || alphaMode === 'BLEND', 'PBR alpha mode')
    check(Number.isFinite(alphaCutoff) && alphaCutoff >= 0, 'PBR alpha cutoff')
    const pbr = spec.pbrMetallicRoughness
    const color = pbr?.baseColorFactor ?? [1, 1, 1, 1]
    const metallic = pbr?.metallicFactor ?? 1
    const roughness = pbr?.roughnessFactor ?? 1
    check(Array.isArray(color) && color.length === 4 && color.every(factor) && factor(metallic) && factor(roughness), 'PBR factors')
    const result: PbrMaterial = { baseColor: [color[0]!, color[1]!, color[2]!], metallic, roughness }
    const coat = spec.extensions?.[clearcoatExtension]
    if (coat !== undefined) {
      check(coat && typeof coat === 'object' && !Array.isArray(coat), 'PBR clearcoat')
      const { clearcoatFactor = 0, clearcoatRoughnessFactor = 0 } = coat
      check(factor(clearcoatFactor) && factor(clearcoatRoughnessFactor), 'PBR clearcoat factors')
      result.clearcoat = clearcoatFactor
      result.clearcoatRoughness = clearcoatRoughnessFactor
      if (coat.clearcoatTexture !== undefined) {
        result.clearcoatMap = await texture(coat.clearcoatTexture)
      }
      if (coat.clearcoatRoughnessTexture !== undefined) {
        result.clearcoatRoughnessMap = await texture(coat.clearcoatRoughnessTexture)
      }
      if (coat.clearcoatNormalTexture !== undefined) {
        const { scale = 1 } = coat.clearcoatNormalTexture ?? {}
        check(Number.isFinite(scale), 'clearcoat normal scale')
        result.clearcoatNormalScale = scale
        result.clearcoatNormalMap = await texture(coat.clearcoatNormalTexture)
      }
    }
    if (alphaMode !== 'OPAQUE') {
      result.alphaMode = alphaMode
      result.opacity = color[3]!
      if (alphaMode === 'MASK') {
        result.alphaCutoff = alphaCutoff
      }
    }
    const { emissiveFactor, emissiveTexture, occlusionTexture } = spec
    if (emissiveFactor !== undefined) {
      check(Array.isArray(emissiveFactor) && emissiveFactor.length === 3
        && factor(emissiveFactor[0]!) && factor(emissiveFactor[1]!) && factor(emissiveFactor[2]!), 'PBR emissive factor')
      result.emissive = [emissiveFactor[0]!, emissiveFactor[1]!, emissiveFactor[2]!]
    }
    if (occlusionTexture !== undefined) {
      const { strength = 1 } = occlusionTexture ?? {}
      check(factor(strength), 'PBR occlusion strength')
      result.occlusionStrength = strength
    }
    if (pbr?.baseColorTexture) {
      result.baseColorMap = await texture(pbr.baseColorTexture)
    }
    if (pbr?.metallicRoughnessTexture) {
      result.metallicRoughnessMap = await texture(pbr.metallicRoughnessTexture)
    }
    if (spec.normalTexture) {
      result.normalScale = spec.normalTexture.scale ?? 1
      check(Number.isFinite(result.normalScale), 'normal scale')
      result.normalMap = await texture(spec.normalTexture)
    }
    if (emissiveTexture !== undefined) {
      result.emissiveMap = await texture(emissiveTexture)
    }
    if (occlusionTexture !== undefined) {
      result.occlusionMap = await texture(occlusionTexture)
    }
    materials.set(index, result)
    return result
  }

  for (const node of nodes) {
    const mesh = doc.nodes![node.index]!.mesh
    if (mesh === undefined) {
      continue
    }
    const primitives = doc.meshes?.[mesh]?.primitives
    check(integer(mesh) && primitives?.length && meshes.length + primitives.length <= 65536, 'PBR mesh')
    const m = node.worldMatrix
    const key = `${mesh}:${m.subarray(0, 12).join(',')}:`
    for (const [i, spec] of primitives.entries()) {
      let shape = parts.get(key + i)
      if (!shape) {
        shape = geometry(input, mesh, i, m, budget, expanded)
        parts.set(key + i, shape)
      }
      const mat = materials.get(spec.material) ?? await material(spec.material)
      check(shape.uvs || !(mat.normalMap || mat.baseColorMap || mat.metallicRoughnessMap || mat.emissiveMap || mat.occlusionMap
        || mat.clearcoatMap || mat.clearcoatRoughnessMap || mat.clearcoatNormalMap), 'PBR UVs')
      const part = createPbrMesh(shape, mat)
      part.position[0] = m[12]!
      part.position[1] = m[13]!
      part.position[2] = m[14]!
      bind?.(part, node.index, i, expanded?.get(shape))
      meshes.push(part)
    }
  }
  return loadedScene(meshes, textures, parts)
}

/** 加载包含不透明、裁切或混合材质的静态 glTF 2.0 场景。按节点应用变换，基色、法线、自发光和遮蔽/粗糙度/金属度合图可共享解码结果。 */
export async function loadGltfPbrScene(source: unknown, options: GltfPbrSceneOptions = {}) {
  return readPbrScene(openPbrScene(source, options, false), options)
}
