interface AccessorSpec {
  bufferView?: number
  byteOffset?: number
  count: number
  type: string
  componentType: number
  normalized?: boolean
  sparse?: {
    count: number
    indices: { bufferView: number, byteOffset?: number, componentType: number }
    values: { bufferView: number, byteOffset?: number }
  }
}

type AccessorKind = 'float' | 'joint'

interface Document {
  asset: { version: string }
  extensionsRequired?: string[]
  meshes: {
    weights?: number[]
    primitives: {
      mode?: number
      attributes: Record<string, number>
      targets?: Record<string, number>[]
      indices?: number
      material?: number
      extensions?: Record<string, unknown>
    }[]
  }[]
  buffers: { byteLength: number, uri?: string }[]
  bufferViews: { buffer: number, byteOffset?: number, byteLength: number, byteStride?: number, target?: number, extensions?: Record<string, unknown> }[]
  accessors: AccessorSpec[]
}

export interface GltfAccessor {
  count: number
  read: (index: number, component?: number) => number
}

// 不同打包入口之间也能组合读取器。仅向选定的输入附加能力，普通模型不引入解码器。
export const gltfSource = Symbol.for('wevu.gltf.source')

export type SparseReader = (
  accessor: AccessorSpec,
  type: string,
  kind: AccessorKind | undefined,
  views: Document['bufferViews'],
  dense: (spec: AccessorSpec, type: string, kind?: AccessorKind) => GltfAccessor,
) => GltfAccessor

export type ViewReader = (index: number, view: Document['bufferViews'][number], range: GltfInput['bufferRange']) => DataView | undefined

export interface GltfSource {
  [gltfSource]: (options: GltfMeshOptions, extensions?: readonly string[], decode?: ViewReader, sparse?: SparseReader) => GltfInput
}

export interface GltfInput {
  doc: Document
  accessor: (index: number, type: string, kind?: AccessorKind) => GltfAccessor
  bufferView: (index: number) => DataView
  bufferRange: (buffer: number, start: number, length: number) => DataView
  texture?: (index: number) => { width: number, height: number, rgba: Uint8Array } | undefined
}

export interface GltfMeshOptions {
  /** 按文件中的网格和图元下标选取，均默认 0。 */
  mesh?: number
  primitive?: number
  /** 外部二进制由宿主预加载。不会自动请求 URI。 */
  resolveBuffer?: (uri: string) => ArrayBuffer
  /** 顶点色乘数，默认白色。 */
  tint?: readonly [number, number, number]
}

export function check(ok: unknown, field: string): asserts ok {
  if (!ok) {
    throw new TypeError(`Invalid or unsupported glTF ${field}`)
  }
}

export function integer(n: number) {
  return Number.isSafeInteger(n) && n >= 0
}

function binary(data: ArrayBuffer) {
  const view = new DataView(data)
  const length = data.byteLength
  const word = (i: number) => view.getUint32(i, true)
  check(length >= 20 && word(0) === 0x46546C67 && word(4) === 2 && word(8) === length, 'GLB header')
  let doc: Document | undefined
  let bin: Uint8Array | undefined
  for (let i = 12; i < length;) {
    check(i + 8 <= length, 'chunk header')
    const size = word(i)
    const type = word(i + 4)
    check(size % 4 === 0 && i + 8 + size <= length, 'chunk length')
    if (i === 12) {
      check(type === 0x4E4F534A, 'JSON chunk')
      let text = ''
      for (const b of new Uint8Array(data, i + 8, size)) {
        text += b >= 128 || b === 37 ? `%${b.toString(16)}` : String.fromCharCode(b)
      }
      doc = JSON.parse(decodeURIComponent(text))
    }
    else if (type === 0x004E4942) {
      check(!bin && i === 20 + word(12), 'BIN chunk')
      bin = new Uint8Array(data, i + 8, size)
    }
    else {
      check(type !== 0x4E4F534A, 'duplicate JSON')
    }
    i += 8 + size
  }
  return { doc, bin }
}

export function decodeGltfBase64(data: string, length: number) {
  check(data.length === Math.ceil(length / 3) * 4 && /^[A-Z0-9+/]+={0,2}$/i.test(data) && data.length * 3 / 4 - (data.endsWith('==') ? 2 : Number(data.endsWith('='))) === length, 'data URI')
  const bytes = new Uint8Array(length)
  let bits = 0
  let value = 0
  let offset = 0
  for (const c of data) {
    if (c === '=') {
      break
    }
    value = (value << 6) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.indexOf(c)
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes[offset++] = value >>> bits
    }
  }
  return bytes
}

export function openGltf(
  source: unknown,
  options: GltfMeshOptions,
  allowedExtensions?: readonly string[],
  decodeView?: ViewReader,
  sparse?: SparseReader,
): GltfInput {
  const open = (source as GltfSource | null)?.[gltfSource]
  if (open) {
    return open(options, allowedExtensions, decodeView, sparse)
  }
  const { doc, bin } = source instanceof ArrayBuffer ? binary(source) : { doc: (typeof source === 'string' ? JSON.parse(source) : source) as Document, bin: undefined }
  check(doc?.asset?.version === '2.0', 'asset')
  const { extensionsRequired: required, bufferViews: views } = doc
  check(!required?.length || (allowedExtensions && required.every(name => allowedExtensions.includes(name))), 'asset')
  const buffers = new Map<number, Uint8Array>()
  function bufferRange(buffer: number, start: number, length: number) {
    check(integer(buffer) && integer(length), 'bufferView')
    const spec = doc!.buffers?.[buffer]
    check(spec && integer(spec.byteLength), 'buffer')
    const { uri, byteLength } = spec
    let bytes = buffers.get(buffer)
    if (!bytes) {
      if (uri === undefined) {
        check(buffer === 0 && bin && bin.length - byteLength <= 3, 'BIN')
        bytes = bin
      }
      else if (uri.startsWith('data:')) {
        const data = uri.replace(/^data:application\/(?:octet-stream|gltf-buffer);base64,/, '')
        check(data !== uri, 'data URI')
        bytes = decodeGltfBase64(data, byteLength)
      }
      else {
        const external = options.resolveBuffer?.(uri)
        check(external instanceof ArrayBuffer, 'external buffer')
        bytes = new Uint8Array(external)
      }
      check(bytes.byteLength >= byteLength, 'buffer size')
      buffers.set(buffer, bytes)
    }
    check(integer(start) && start + length <= byteLength, 'bufferView range')
    return new DataView(bytes.buffer, bytes.byteOffset + start, length)
  }
  function bufferView(index: number) {
    const v = views?.[index]
    check(integer(index) && v, 'bufferView')
    return decodeView?.(index, v, bufferRange) ?? bufferRange(v.buffer, v.byteOffset ?? 0, v.byteLength)
  }
  function dense(a: AccessorSpec, type: string, kind?: AccessorKind) {
    const view = bufferView(a.bufferView!)
    const scalar = type === 'SCALAR'
    const { componentType: code, normalized, count, byteOffset: offset = 0 } = a
    const { byteStride, byteOffset = 0 } = views[a.bufferView!]!
    const small = code === 5121 || code === 5123
    const float = code === 5126 && !normalized
    check(kind === 'joint' ? small && !normalized : kind === 'float' ? float : scalar ? !normalized && (small || code === 5125) && byteStride === undefined : float || (small && normalized && type !== 'VEC3'), 'component type')
    const size = code === 5121 ? 1 : code === 5123 ? 2 : 4
    const width = size * (scalar ? 1 : type === 'MAT4' ? 16 : Number(a.type[3]))
    const stride = byteStride ?? width
    check(integer(offset) && byteOffset % size === 0 && offset % size === 0 && integer(stride) && stride >= width && stride <= 252 && (byteStride === undefined || stride % 4 === 0) && offset + (count - 1) * stride + width <= view.byteLength, 'accessor range')
    return { count, read(i: number, component = 0) {
      const p = offset + stride * i + component * size
      const n = code === 5126 ? view.getFloat32(p, true) : size === 4 ? view.getUint32(p, true) : size === 2 ? view.getUint16(p, true) : view.getUint8(p)
      check(Number.isFinite(n), 'component')
      return normalized ? n / (size === 1 ? 255 : 65535) : n
    } }
  }
  function accessor(index: number, type: string, kind?: AccessorKind) {
    const a = doc!.accessors?.[index]
    check(integer(index) && a && a.type === (type === 'COLOR' ? 'VEC3' : type) && integer(a.count) && a.count > 0, 'accessor')
    if (a.sparse !== undefined) {
      check(sparse, 'sparse accessor')
      return sparse(a, type, kind, views, dense)
    }
    return dense(a, type, kind)
  }
  return { doc, accessor, bufferView, bufferRange }
}

export function readPrimitive(input: ReturnType<typeof openGltf>, options: GltfMeshOptions, limit = 1_000_000) {
  const { doc, accessor } = input
  const primitive = doc.meshes?.[options.mesh ?? 0]?.primitives?.[options.primitive ?? 0]
  check(primitive && (primitive.mode ?? 4) === 4, 'triangle primitive')
  const { POSITION, NORMAL, TEXCOORD_0 } = primitive.attributes
  const position = accessor(POSITION!, 'VEC3')
  const normal = NORMAL === undefined ? undefined : accessor(NORMAL, 'VEC3')
  const uv = TEXCOORD_0 === undefined ? undefined : accessor(TEXCOORD_0, 'VEC2')
  const indices = primitive.indices === undefined ? undefined : accessor(primitive.indices, 'SCALAR')
  const count = indices?.count ?? position.count
  check(count % 3 === 0 && count <= limit && (!normal || normal.count === position.count) && (!uv || uv.count === position.count), 'vertex count')
  const vertices = new Float32Array(count * 6)
  const normals: Float32Array | undefined = normal && new Float32Array(count * 3)
  const uvs = uv && new Float32Array(count * 2)
  const tint = options.tint ?? [1, 1, 1]
  for (let i = 0; i < count; i++) {
    const j = indices ? indices.read(i) : i
    check(j < position.count, 'index')
    for (let k = 0; k < 3; k++) {
      vertices[i * 6 + k] = position.read(j, k)
      vertices[i * 6 + k + 3] = tint[k]!
      if (normal && normals) {
        normals[i * 3 + k] = normal.read(j, k)
      }
      if (uv && uvs && k < 2) {
        uvs[i * 2 + k] = uv.read(j, k)
      }
    }
  }
  return { vertices, normals, uvs, materialIndex: primitive.material }
}

/** 解码一个 glTF 2.0 三角图元，返回网格局部空间的非索引 XYZRGB、法线和 UV。 */
export function loadGltfMesh(source: unknown, options: GltfMeshOptions = {}) {
  return readPrimitive(openGltf(source, options), options)
}
