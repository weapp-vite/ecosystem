import type { GltfInput, GltfMeshOptions, GltfSource, ViewReader } from '../3d/gltf'
import type { StudioMesh } from './assets/mesh'
import type { DracoDecoderModule } from './draco/module'
import type { Ktx2DecodeOptions, Ktx2Image } from './ktx2'
import { check, decodeGltfBase64, gltfSource, integer, openGltf } from '../3d/gltf'
import { readIndexedPrimitive } from './assets/mesh'
import { attachDraco } from './draco/input'
import { decodeKtx2 } from './ktx2'
import { meshoptLayout } from './meshopt'

const basis = 'KHR_texture_basisu'
const compression = ['EXT_meshopt_compression', 'KHR_meshopt_compression', basis]

export interface StudioMeshoptDecoder {
  ready: Promise<unknown>
  decodeGltfBuffer: (target: Uint8Array, count: number, stride: number, bytes: Uint8Array, mode: string, filter?: string) => void
}

interface CompressedView {
  buffer: number
  byteOffset?: number
  byteLength: number
  byteStride: number
  count: number
  mode: string
  filter?: string
}

function meshoptViews(decoder: StudioMeshoptDecoder): ViewReader {
  const views = new Map<number, DataView>()
  let total = 0
  return (index, view, bufferRange) => {
    const ext = (view.extensions?.KHR_meshopt_compression ?? view.extensions?.EXT_meshopt_compression) as CompressedView | undefined
    if (ext === undefined) {
      return
    }
    const cached = views.get(index)
    if (cached) {
      return cached
    }
    const { count, byteStride: stride, mode, filter = 'NONE' } = ext
    check(meshoptLayout(count, stride, mode, filter) === view.byteLength && (view.byteStride === undefined || view.byteStride === stride)
      && integer(ext.byteLength) && ext.byteLength > 0, 'meshopt size')
    total += view.byteLength
    check(total <= 64 * 1024 * 1024 && ext.byteLength <= 64 * 1024 * 1024, 'meshopt budget')
    const encoded = bufferRange(ext.buffer, ext.byteOffset ?? 0, ext.byteLength)
    const data = new Uint8Array(view.byteLength)
    decoder.decodeGltfBuffer(data, count, stride, new Uint8Array(encoded.buffer, encoded.byteOffset, encoded.byteLength), mode, filter)
    const decoded = new DataView(data.buffer)
    views.set(index, decoded)
    return decoded
  }
}

/** 把 Meshopt 解码接入 glTF 场景、蒙皮、形变及动画。解压缓存和 64 MiB 预算按每次打开模型隔离。 */
export async function withMeshoptGltf(source: unknown, decoder: StudioMeshoptDecoder): Promise<object> {
  await decoder.ready
  return {
    [gltfSource]: (options, extensions = [], _decode, sparse) =>
      openGltf(source, options, [...extensions, ...compression], meshoptViews(decoder), sparse),
  } satisfies GltfSource
}

/** 按加载器实际读取的图元解压 Draco 几何与蒙皮；动画等未编码的属性仍使用原访问器。 */
export function withDracoGltf(source: unknown, decoder: DracoDecoderModule): object {
  return {
    [gltfSource](options, extensions = [], decode, sparse) {
      const input = openGltf(source, options, [...extensions, 'KHR_draco_mesh_compression', basis], decode, sparse)
      return attachDraco(input, decoder)
    },
  } satisfies GltfSource
}

/** 按图元解压引用的 Meshopt 缓冲。外部文件须由调用者明确解析，不向网络发起请求。 */
export async function readMeshoptGltfMesh(source: unknown, decoder: StudioMeshoptDecoder, options: Pick<GltfMeshOptions, 'mesh' | 'primitive' | 'resolveBuffer'> = {}): Promise<StudioMesh> {
  return readIndexedPrimitive(openGltf(await withMeshoptGltf(source, decoder), options), options)
}

export interface GltfTextureOptions extends Ktx2DecodeOptions {
  /** glTF textures 数组下标。 */
  texture?: number
  resolveBuffer?: GltfMeshOptions['resolveBuffer']
  resolveImage?: (uri: string) => Uint8Array
}

interface ImageSpec {
  uri?: string
  bufferView?: number
  mimeType?: string
}

interface TextureDoc {
  textures?: { source?: number, extensions?: { KHR_texture_basisu?: { source: number } } }[]
  images?: ImageSpec[]
}

function ktx2Source(doc: TextureDoc, index: number, optional: boolean) {
  const texture = doc.textures?.[index]
  const extension = texture?.extensions?.KHR_texture_basisu
  const id = extension === undefined ? texture?.source : extension?.source
  check(integer(index) && id !== undefined && integer(id), 'texture index')
  const image = doc.images?.[id]
  check(image, 'texture image')
  if (optional && !extension && image.mimeType !== 'image/ktx2' && !image.uri?.startsWith('data:image/ktx2;base64,')) {
    return
  }
  check(image.mimeType === undefined || image.mimeType === 'image/ktx2', 'KTX2 image')
  return { id, image }
}

function readImage(input: GltfInput, image: ImageSpec, options: GltfTextureOptions) {
  let data: Uint8Array
  if (image.bufferView !== undefined) {
    check(image.uri === undefined && image.mimeType === 'image/ktx2', 'KTX2 bufferView')
    const view = input.bufferView(image.bufferView)
    data = new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
  }
  else {
    const uri = image.uri
    check(typeof uri === 'string' && uri.length > 0, 'KTX2 URI')
    const inline = 'data:image/ktx2;base64,'
    if (uri.startsWith(inline)) {
      const value = uri.slice(inline.length)
      const length = value.length / 4 * 3 - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0)
      check(integer(length) && length <= 64 * 1024 * 1024, 'KTX2 inline size')
      data = decodeGltfBase64(value, length)
    }
    else {
      const resolved = options.resolveImage?.(uri)
      check(resolved instanceof Uint8Array, 'external KTX2 image')
      data = resolved
    }
  }
  return decodeKtx2(data, options)
}

/** 读取 KHR_texture_basisu 对应的 KTX2 图像，也支持直接声明的 image/ktx2。 */
export function readGltfKtx2(source: unknown, options: GltfTextureOptions = {}) {
  const input = openGltf(source, options, [...compression, 'KHR_draco_mesh_compression'])
  const { image } = ktx2Source(input.doc as TextureDoc, options.texture ?? 0, false)!
  return readImage(input, image, options)
}

/** 让场景、动画和角色组按实际使用的基础色贴图解码 KTX2。同一次加载共享同一图像，普通图片仍走 resolveImage。 */
export function withKtx2Gltf(source: unknown, options: Omit<GltfTextureOptions, 'texture' | 'resolveBuffer'> = {}): object {
  return {
    [gltfSource](load, extensions = [], decode, sparse) {
      const input = openGltf(source, load, [...extensions, basis], decode, sparse)
      const images = new Map<number, Ktx2Image>()
      return {
        ...input,
        texture(index) {
          const entry = ktx2Source(input.doc as TextureDoc, index, true)
          if (!entry) {
            return input.texture?.(index)
          }
          let pixels = images.get(entry.id)
          if (!pixels) {
            pixels = readImage(input, entry.image, options)
            images.set(entry.id, pixels)
          }
          return pixels
        },
      }
    },
  } satisfies GltfSource
}
