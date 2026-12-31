import type { StudioImage, StudioTexture } from './assets/texture'
import { blockBytes, decodeStudioTexture, encodeStudioTexture } from './assets/texture'

/** 由宿主初始化的 Basis Universal 实例；只依赖 RGBA32 转码所需的接口。 */
export interface Ktx2Basis {
  createKTX2Transcoder: () => {
    init: (bytes: Uint8Array) => boolean
    startTranscoding: () => boolean
    transcodeImageLevel: (options: { format: 13, level: number }) => { width: number, height: number, data: Uint8Array } | null
    dispose: () => void
  }
}

export interface Ktx2DecodeOptions {
  /** 从 0 开始的 mip 索引，默认读取原图。 */
  level?: number
  /** 仅 ETC1S、UASTC 需要，包含 UASTC 的 Zstandard 解压。 */
  basis?: Ktx2Basis
}

export interface Ktx2EncodeOptions {
  /** 默认保留 RGBA8；BC1 仅支持不透明图像。 */
  format?: 'rgba8' | StudioTexture['format']
  /** 只设置 RGB 传递函数，不变换像素；默认线性。 */
  srgb?: boolean
}

export type Ktx2Format = 'rgba8' | StudioTexture['format'] | 'etc1s' | 'uastc'

/** 指定 mip 的直通 Alpha 像素及来源信息；srgb 不作用于 Alpha。 */
export interface Ktx2Image extends StudioImage {
  format: Ktx2Format
  srgb: boolean
  level: number
  levelCount: number
}

const MAGIC = [0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A]
const HEADER = 80
const INDEX = 24
const ETC1S = 163
const UASTC = 166

// Vulkan 线性/sRGB 格式与 Khronos DFD 模型、块字节数和通道顺序。
const formats = [
  { format: 'rgba8', linear: 37, srgb: 43, model: 1, bytes: 4, channels: [0, 1, 2, 15] },
  { format: 'bc1', linear: 131, srgb: 132, model: 128, bytes: 8, channels: [0] },
  { format: 'bc1', linear: 133, srgb: 134, model: 128, bytes: 8, channels: [1] },
  { format: 'bc3', linear: 137, srgb: 138, model: 130, bytes: 16, channels: [15, 0] },
] as const

function checkSize(width: number, height: number, levels: number) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 4096 || height > 4096) {
    throw new RangeError('Invalid KTX2 dimensions (1–4096)')
  }
  if (!levels || levels > 1 + Math.floor(Math.log2(Math.max(width, height)))) {
    throw new RangeError('Invalid KTX2 level count')
  }
}

function align(offset: number, alignment: number) {
  return Math.ceil(offset / alignment) * alignment
}

function levelBytes(format: Ktx2Format, width: number, height: number) {
  if (format === 'rgba8') {
    return width * height * 4
  }
  // BasisLZ 的 uncompressedByteLength 固定为 0，UASTC 每个 4×4 块为 16 字节。
  return format === 'etc1s' ? 0 : blockBytes(width, height, format === 'uastc' ? 'bc3' : format)
}

function writeDescriptor(view: DataView, start: number, size: number, info: typeof formats[number], srgb: boolean) {
  view.setUint32(start, size, true)
  view.setUint16(start + 8, 2, true)
  view.setUint16(start + 10, size - 4, true)
  view.setUint8(start + 12, info.model)
  view.setUint8(start + 13, 1) // BT.709
  view.setUint8(start + 14, srgb ? 2 : 1)
  const plain = info.format === 'rgba8'
  view.setUint32(start + 16, plain ? 0 : 0x0303, true)
  view.setUint8(start + 20, info.bytes)
  const bits = plain ? 8 : 64
  for (let i = 0; i < info.channels.length; i++) {
    const offset = start + 28 + i * 16
    const channel = info.channels[i]
    view.setUint16(offset, bits * i, true)
    view.setUint8(offset + 2, bits - 1)
    view.setUint8(offset + 3, channel === 15 && srgb ? channel | 0x10 : channel)
    view.setUint32(offset + 12, plain ? 255 : 0xFFFFFFFF, true)
  }
}

/** 写入单张二维图像或从大到小排列的 mip 链。每级宽高向下取半，最小为 1。 */
export function encodeKtx2(input: StudioImage | readonly StudioImage[], { format = 'rgba8', srgb = false }: Ktx2EncodeOptions = {}): Uint8Array {
  const levels = 'rgba' in input ? [input] : input
  const info = formats.find(entry => entry.format === format)
  if (!info || !levels.length) {
    throw new TypeError('KTX2 encoding requires a supported format and at least one level')
  }
  const { width, height } = levels[0]
  checkSize(width, height, levels.length)
  const dfd = HEADER + levels.length * INDEX
  const dfdSize = 28 + 16 * info.channels.length
  let size = align(dfd + dfdSize, info.bytes)
  for (let i = 0; i < levels.length; i++) {
    const image = levels[i]
    if (image.width !== Math.max(1, width >> i) || image.height !== Math.max(1, height >> i) || image.rgba.length !== image.width * image.height * 4) {
      throw new RangeError(`Invalid KTX2 RGBA8 image at level ${i}`)
    }
    size += levelBytes(format, image.width, image.height)
  }
  const bytes = new Uint8Array(size)
  const view = new DataView(bytes.buffer)
  bytes.set(MAGIC)
  view.setUint32(12, srgb ? info.srgb : info.linear, true)
  view.setUint32(16, 1, true)
  view.setUint32(20, width, true)
  view.setUint32(24, height, true)
  view.setUint32(36, 1, true)
  view.setUint32(40, levels.length, true)
  view.setUint32(48, dfd, true)
  view.setUint32(52, dfdSize, true)
  writeDescriptor(view, dfd, dfdSize, info, srgb)
  // 索引从原图开始，数据则从最小 mip 开始。所有支持的格式每级长度均为整块。
  for (let i = 0; i < levels.length; i++) {
    const data = format === 'rgba8' ? levels[i].rgba : encodeStudioTexture(levels[i], format).blocks
    const index = HEADER + i * INDEX
    size -= data.length
    view.setUint32(index, size, true)
    view.setUint32(index + 8, data.length, true)
    view.setUint32(index + 16, data.length, true)
    bytes.set(data, size)
  }
  return bytes
}

// 小程序无需 BigInt；当前尺寸范围内的合法偏移和长度均可由低 32 位表示。
function uint64(view: DataView, offset: number) {
  if (view.getUint32(offset + 4, true)) {
    throw new RangeError('KTX2 offset or length exceeds 32 bits')
  }
  return view.getUint32(offset, true)
}

function readFormat(view: DataView, dfd: number, length: number, scheme: number) {
  if (length < 44 || length % 4 || dfd + length > view.byteLength || view.getUint32(dfd, true) !== length
    || view.getUint32(dfd + 4, true) || view.getUint16(dfd + 8, true) !== 2) {
    throw new RangeError('Invalid KTX2 data format descriptor')
  }
  const descriptorSize = view.getUint16(dfd + 10, true)
  const samples = (descriptorSize - 24) / 16
  if (descriptorSize + 4 > length || !Number.isInteger(samples) || samples < 1) {
    throw new RangeError('Invalid KTX2 sample descriptor size')
  }
  const vk = view.getUint32(12, true)
  const model = view.getUint8(dfd + 12)
  const transfer = view.getUint8(dfd + 14)
  const srgb = transfer === 2
  const dimensions = view.getUint32(dfd + 16, true)
  const planes = view.getUint32(dfd + 20, true)
  if (view.getUint8(dfd + 15)) {
    throw new TypeError('KTX2 requires straight alpha')
  }
  if (transfer !== 1 && !srgb) {
    throw new TypeError(`Unsupported KTX2 transfer function ${transfer}`)
  }
  if (!vk && (model === ETC1S || model === UASTC)) {
    const etc1s = model === ETC1S
    if (etc1s ? scheme !== 1 : scheme !== 0 && scheme !== 2) {
      throw new TypeError(`Unsupported KTX2 Basis supercompression ${scheme}`)
    }
    // 旧版 Basis 编码器为超压缩数据写入全零 bytesPlane，仍属可读取的文件。
    const expectedPlanes = etc1s ? (samples === 2 ? 0x0808 : 8) : 16
    if (dimensions !== 0x0303 || samples > (etc1s ? 2 : 1) || (planes !== expectedPlanes && !(scheme && !planes))) {
      throw new RangeError('Invalid KTX2 Basis block descriptor')
    }
    return { format: etc1s ? 'etc1s' : 'uastc', srgb, opaque: false, alignment: scheme ? 1 : 16, slices: etc1s ? samples : 0 } as const
  }
  const info = formats.find(entry => entry.linear === vk || entry.srgb === vk)
  if (!info) {
    throw new TypeError(`Unsupported KTX2 vkFormat ${vk}, color model ${model}`)
  }
  if (scheme) {
    throw new TypeError(`Unsupported KTX2 supercompression ${scheme} for ${info.format}`)
  }
  if ((info.srgb === vk) !== srgb) {
    throw new TypeError('Inconsistent KTX2 transfer function')
  }
  const plain = info.format === 'rgba8'
  if (model !== info.model || samples !== info.channels.length || dimensions !== (plain ? 0 : 0x0303) || planes !== info.bytes) {
    throw new RangeError('Invalid KTX2 block descriptor')
  }
  for (let i = 0; i < samples; i++) {
    const sample = dfd + 28 + 16 * i
    const bits = plain ? 8 : 64
    if (view.getUint16(sample, true) !== i * bits || view.getUint8(sample + 2) !== bits - 1 || (view.getUint8(sample + 3) & 0xEF) !== info.channels[i]) {
      throw new RangeError('Invalid KTX2 channel descriptor')
    }
  }
  return { format: info.format, srgb, opaque: info.format === 'bc1' && info.channels[0] === 0, alignment: info.bytes, slices: 0 }
}

function readMetadataEnd(view: DataView, start: number, levels: number, slices: number) {
  const kvd = view.getUint32(56, true)
  const size = view.getUint32(60, true)
  const end = start + size
  if ((size || kvd) && (kvd !== start || size % 4 || end > view.byteLength)) {
    throw new RangeError('Invalid KTX2 key/value data')
  }
  for (let offset = start; offset < end;) {
    const entrySize = view.getUint32(offset, true)
    offset += 4
    if (entrySize < 2 || offset + entrySize > end || !view.getUint8(offset)) {
      throw new RangeError('Invalid KTX2 key/value entry')
    }
    const next = offset + entrySize
    while (offset < next && view.getUint8(offset)) {
      offset++
    }
    if (offset === next) {
      throw new RangeError('Unterminated KTX2 key')
    }
    offset = align(next, 4)
  }
  const sgd = uint64(view, 64)
  const length = uint64(view, 72)
  if (!slices) {
    if (sgd || length) {
      throw new RangeError('Unexpected KTX2 supercompression global data')
    }
    return end
  }
  // BasisLZ 头部之后，每个二维 mip 有一个图像描述符，再跟码本和表。
  const descriptors = 20 + 20 * levels
  if (sgd !== align(end, 8) || length < descriptors || sgd + length > view.byteLength || view.getUint32(sgd + 16, true)
    || length !== descriptors + view.getUint32(sgd + 4, true) + view.getUint32(sgd + 8, true) + view.getUint32(sgd + 12, true)) {
    throw new RangeError('Invalid KTX2 BasisLZ global data')
  }
  for (let i = 0; i < levels; i++) {
    const image = sgd + 20 + 20 * i
    const levelSize = uint64(view, HEADER + i * INDEX + 8)
    const rgbOffset = view.getUint32(image + 4, true)
    const rgbLength = view.getUint32(image + 8, true)
    const alphaOffset = view.getUint32(image + 12, true)
    const alphaLength = view.getUint32(image + 16, true)
    if (!rgbLength || rgbOffset + rgbLength > levelSize
      || (slices === 1 ? alphaOffset || alphaLength : !alphaLength || alphaOffset + alphaLength > levelSize)) {
      throw new RangeError(`Invalid KTX2 BasisLZ slices for level ${i}`)
    }
  }
  return sgd + length
}

function transcode(bytes: Uint8Array, basis: Ktx2Basis | undefined, level: number, width: number, height: number) {
  if (!basis) {
    throw new TypeError('KTX2 ETC1S/UASTC requires a Basis Universal transcoder')
  }
  const decoder = basis.createKTX2Transcoder()
  try {
    if (!decoder.init(bytes) || !decoder.startTranscoding()) {
      throw new Error('Failed to initialize KTX2 Basis transcoding')
    }
    const result = decoder.transcodeImageLevel({ format: 13, level }) // cTFRGBA32
    if (!result || result.width !== width || result.height !== height || result.data.length !== width * height * 4) {
      throw new Error(`Failed to transcode KTX2 Basis level ${level}`)
    }
    // WASM 堆在释放转码器或再次调用时失效。
    return new Uint8Array(result.data)
  }
  finally {
    decoder.dispose()
  }
}

/** 解码二维非数组 KTX2 的指定 mip；未压缩的 RGBA8 与输入共享内存，不做色彩空间转换。 */
export function decodeKtx2(bytes: Uint8Array, { level = 0, basis }: Ktx2DecodeOptions = {}): Ktx2Image {
  if (bytes.length < HEADER || MAGIC.some((byte, i) => byte !== bytes[i])) {
    throw new TypeError('Invalid KTX2 header')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(16, true) !== 1 || view.getUint32(28, true) || view.getUint32(32, true) || view.getUint32(36, true) !== 1) {
    throw new TypeError('KTX2 requires a non-array 2D texture with typeSize 1')
  }
  const baseWidth = view.getUint32(20, true)
  const baseHeight = view.getUint32(24, true)
  const count = view.getUint32(40, true)
  const levelCount = count || 1
  checkSize(baseWidth, baseHeight, levelCount)
  if (!Number.isInteger(level) || level < 0 || level >= levelCount) {
    throw new RangeError('KTX2 mip level out of range')
  }
  const scheme = view.getUint32(44, true)
  const dfd = view.getUint32(48, true)
  const dfdSize = view.getUint32(52, true)
  if (dfd !== HEADER + INDEX * levelCount) {
    throw new RangeError('Invalid KTX2 descriptor offset')
  }
  const { format, srgb, opaque, alignment, slices } = readFormat(view, dfd, dfdSize, scheme)
  if (!count && format !== 'rgba8') {
    throw new RangeError('Compressed KTX2 requires a nonzero level count')
  }
  let end = readMetadataEnd(view, dfd + dfdSize, levelCount, slices)
  for (let i = levelCount - 1; i >= 0; i--) {
    const index = HEADER + i * INDEX
    const offset = uint64(view, index)
    const size = uint64(view, index + 8)
    const expected = levelBytes(format, Math.max(1, baseWidth >> i), Math.max(1, baseHeight >> i))
    if (offset !== align(end, alignment) || !size || offset + size > bytes.length || (!scheme && size !== expected) || uint64(view, index + 16) !== expected) {
      throw new RangeError(`Invalid KTX2 mip level ${i} offset or length`)
    }
    end = offset + size
  }
  const width = Math.max(1, baseWidth >> level)
  const height = Math.max(1, baseHeight >> level)
  let rgba: Uint8Array
  if (format === 'etc1s' || format === 'uastc') {
    rgba = transcode(bytes, basis, level, width, height)
  }
  else {
    const index = HEADER + level * INDEX
    const offset = view.getUint32(index, true)
    const blocks = bytes.subarray(offset, offset + view.getUint32(index + 8, true))
    rgba = format === 'rgba8' ? blocks : decodeStudioTexture({ width, height, blocks, format }).rgba
    // BC1 RGB 与 RGBA 的第四个选择器分别表示不透明黑和透明黑。
    if (opaque) {
      for (let i = 3; i < rgba.length; i += 4) {
        rgba[i] = 255
      }
    }
  }
  return { width, height, rgba, format, level, levelCount, srgb }
}
