import type { StudioMesh } from './assets/mesh'
import type { StudioTexture } from './assets/texture'
import { checkCounts, indexBytes, readAttribute, readIndices, readNormals, writeAttribute, writeIndices, writeNormals } from './assets/mesh'
import { blockBytes } from './assets/texture'

export { readStudioGltfMesh, type StudioMesh } from './assets/mesh'
export { decodeStudioTexture, encodeStudioTexture, type StudioImage, type StudioTexture } from './assets/texture'

/** WVA1 单网格包。纹理保留压缩态，可直接上传或按需调用 decodeStudioTexture。 */
export interface StudioAsset {
  mesh: StudioMesh
  texture?: StudioTexture
}

const MAGIC = 0x31415657 // WVA1，小端序
const HEADER = 20
const NORMALS = 1
const UVS = 2
const BC1 = 4
const BC3 = 8
const FIXED = 16

function attributeBytes(vertices: number, flags: number) {
  return (3 + (flags & UVS ? 2 : 0)) * (8 + vertices * 2) + (flags & NORMALS ? vertices * 4 : 0)
}

/** 离线编码。位置、UV 按轴量化为 16 位；法线保留方向，索引和 BC 区块无损。 */
export function packStudioAsset({ mesh, texture }: StudioAsset) {
  const { positions, normals, uvs, indices } = mesh
  const vertices = positions.length / 3
  checkCounts(vertices, indices.length)
  if ((normals && normals.length !== positions.length) || (uvs && uvs.length !== vertices * 2)) {
    throw new RangeError('Mismatched mesh attribute count')
  }
  if (texture && texture.blocks.byteLength !== blockBytes(texture.width, texture.height, texture.format)) {
    throw new RangeError('Invalid BC block length')
  }
  const compressed = indexBytes(indices, vertices)
  const fixed = vertices <= 65536 && compressed >= indices.length * 2
  const flags = (normals ? NORMALS : 0) | (uvs ? UVS : 0) | (fixed ? FIXED : 0) | (texture ? texture.format === 'bc3' ? BC3 : BC1 : 0)
  const bytes = new Uint8Array(HEADER + attributeBytes(vertices, flags) + (fixed ? indices.length * 2 : compressed) + (texture?.blocks.length ?? 0))
  const view = new DataView(bytes.buffer)
  view.setUint32(0, MAGIC, true)
  view.setUint32(4, flags, true)
  view.setUint32(8, vertices, true)
  view.setUint32(12, indices.length, true)
  view.setUint16(16, texture?.width ?? 0, true)
  view.setUint16(18, texture?.height ?? 0, true)
  let offset = writeAttribute(view, HEADER, positions, 3)
  if (uvs) {
    offset = writeAttribute(view, offset, uvs, 2)
  }
  if (normals) {
    offset = writeNormals(view, offset, normals)
  }
  offset = writeIndices(bytes, offset, indices, fixed)
  if (texture) {
    bytes.set(texture.blocks, offset)
  }
  return bytes
}

/** 解码 WVA1，纹理区块与输入共享内存。请勿在使用期间修改或转移原始缓冲区。 */
export function unpackStudioAsset(input: ArrayBuffer | Uint8Array): StudioAsset {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < HEADER || view.getUint32(0, true) !== MAGIC) {
    throw new TypeError('Invalid WVA1 header')
  }
  const flags = view.getUint32(4, true)
  const vertices = view.getUint32(8, true)
  const count = view.getUint32(12, true)
  const width = view.getUint16(16, true)
  const height = view.getUint16(18, true)
  const fixed = Boolean(flags & FIXED)
  const kind = flags & (BC1 | BC3)
  checkCounts(vertices, count)
  if ((flags & ~(NORMALS | UVS | FIXED | BC1 | BC3)) || kind === (BC1 | BC3) || (!kind && (width || height)) || (fixed && vertices > 65536)) {
    throw new RangeError('Invalid WVA1 flags')
  }
  const format = kind === BC3 ? 'bc3' : 'bc1'
  const end = bytes.length - (kind ? blockBytes(width, height, format) : 0)
  const size = end - HEADER - attributeBytes(vertices, flags)
  if (fixed ? size !== count * 2 : size < count || size > count * 3) {
    throw new RangeError('Invalid WVA1 payload length')
  }
  const positions = new Float32Array(vertices * 3)
  let offset = readAttribute(view, HEADER, positions, 3)
  const uvs = flags & UVS ? new Float32Array(vertices * 2) : undefined
  if (uvs) {
    offset = readAttribute(view, offset, uvs, 2)
  }
  const normals = flags & NORMALS ? new Float32Array(vertices * 3) : undefined
  if (normals) {
    offset = readNormals(view, offset, normals)
  }
  const indices = vertices <= 65536 ? new Uint16Array(count) : new Uint32Array(count)
  readIndices(bytes, offset, end, indices, vertices, fixed)
  return {
    mesh: { positions, uvs, normals, indices },
    texture: kind ? { width, height, format, blocks: bytes.subarray(end) } : undefined,
  }
}

/** 每个键共享一次宿主读取和解码。卸载只撤销缓存和未完成请求，不修改已交给调用方的数组。 */
export function createStudioAssetLoader(read: (key: string) => ArrayBuffer | Uint8Array | Promise<ArrayBuffer | Uint8Array>) {
  const entries = new Map<string, { result: Promise<StudioAsset>, cancel: () => void }>()
  let disposed = false
  return {
    load(key: string): Promise<StudioAsset> {
      if (disposed) {
        return Promise.reject(new Error('Asset loader disposed'))
      }
      const cached = entries.get(key)
      if (cached) {
        return cached.result
      }
      // 小程序不依赖 Promise.withResolvers；宿主 I/O 无法中断时也立即通知所有等待者。
      let pending: ((reason: Error) => void) | undefined
      const result = new Promise<StudioAsset>((resolve, reject) => {
        pending = reject
        // 先登记缓存再读取；旧请求迟到时不能解码或删除新一代记录。
        Promise.resolve().then(async () => {
          if (!pending) {
            return
          }
          try {
            const input = await read(key)
            if (pending !== undefined) {
              resolve(unpackStudioAsset(input))
            }
          }
          catch (error) {
            if (pending !== undefined) {
              entries.delete(key)
              reject(error)
            }
          }
          finally {
            pending = undefined
          }
        })
      })
      entries.set(key, {
        result,
        cancel() {
          pending?.(new Error(`Asset unloaded: ${key}`))
          pending = undefined
        },
      })
      return result
    },
    unload(key: string) {
      entries.get(key)?.cancel()
      entries.delete(key)
    },
    dispose() {
      disposed = true
      for (const entry of entries.values()) {
        entry.cancel()
      }
      entries.clear()
    },
  }
}
