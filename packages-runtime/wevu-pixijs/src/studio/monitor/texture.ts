// 使用标准枚举值，不依赖宿主提供 WebGL2 或全局构造函数。
export const cube = 0x8513
const firstFace = 0x8515
const volume = 0x806F

export function bindingTarget(target: number) {
  return target >= firstFace && target < firstFace + 6 ? cube : target
}

// 有大小的内部格式按存储位宽计，不能从上传数组推算（例如 FLOAT 上传到 RGBA16F）。
const sizes = new Map<number, number>()
for (const [bytes, formats] of [
  [1, [0x8229, 0x8F94, 0x8231, 0x8232, 0x8D48]], // R8、STENCIL_INDEX8
  [2, [0x822A, 0x822D, 0x8233, 0x8234, 0x822B, 0x8F95, 0x8237, 0x8238, 0x8056, 0x8057, 0x8D62, 0x81A5]], // R16、RG8、4444、5551、565、深度 16
  [3, [0x8051, 0x8F96, 0x8D8F, 0x8D7D, 0x8C41, 0x81A6]], // RGB8、sRGB、深度 24
  [4, [0x822E, 0x8235, 0x8236, 0x822C, 0x822F, 0x8239, 0x823A, 0x8058, 0x8F97, 0x8D8E, 0x8D7C, 0x8C43]], // R32、RG16、RGBA8
  [4, [0x8059, 0x906F, 0x8C3A, 0x8C3D, 0x8CAC, 0x84F9, 0x88F0]], // 打包 32 位、深度模板
  [6, [0x881B, 0x8D89, 0x8D77]], // RGB16
  [8, [0x8230, 0x823B, 0x823C, 0x881A, 0x8D88, 0x8D76, 0x8CAD]], // RG32、RGBA16、深度 32F + 模板
  [12, [0x8815, 0x8D83, 0x8D71]], // RGB32
  [16, [0x8814, 0x8D82, 0x8D70]], // RGBA32
] as const) {
  for (const format of formats) {
    sizes.set(format, bytes)
  }
}

export function pixelBytes(format: number, type = 0x1401) {
  const sized = sizes.get(format)
  if (sized) {
    return sized
  }
  if (type === 0x8033 || type === 0x8034 || type === 0x8363) {
    return 2
  }
  if (type === 0x8368 || type === 0x8C3B || type === 0x8C3E || type === 0x84FA) {
    return 4
  }
  const stride = type === 0x1401 || type === 0x1400 ? 1 : type >= 0x1404 && type <= 0x1406 ? 4 : 2
  switch (format) {
    case 0x1902: // DEPTH_COMPONENT
      return type === 0x1401 ? 2 : stride
    case 0x1903: // RED
    case 0x1906: // ALPHA
    case 0x1909: // LUMINANCE
      return stride
    case 0x8227: // RG
    case 0x190A: // LUMINANCE_ALPHA
      return 2 * stride
    case 0x1907: // RGB
    case 0x8C40: // SRGB_EXT
      return 3 * stride
    case 0x1908: // RGBA
    case 0x8C42: // SRGB_ALPHA_EXT
      return 4 * stride
    default:
      return 0
  }
}

// 不可变压缩纹理没有上传数组，末级仍需占用完整压缩块。
function blockBytes(format: number, width: number, height: number) {
  const blocks = Math.ceil(width / 4) * Math.ceil(height / 4)
  if (format >= 0x9270 && format <= 0x9279) { // EAC / ETC2
    return blocks * (format === 0x9272 || format === 0x9273 || format >= 0x9278 ? 16 : 8)
  }
  if (format === 0x8D64 || format === 0x83F0 || format === 0x83F1) { // ETC1 / DXT1
    return blocks * 8
  }
  if (format === 0x83F2 || format === 0x83F3) { // DXT3 / DXT5
    return blocks * 16
  }
  return 0
}

interface ImageLevel {
  width: number
  height: number
  depth: number
  pixel: number
  bytes: number
}

export class TextureStorage {
  private images = new Map<number, ImageLevel>()
  private base = 0
  private max = Infinity
  private immutable = false
  private dirty = false
  bytes = 0

  parameter(name: number, value: number) {
    this.dirty = true
    if (name === 0x813C) {
      this.base = value
    }
    if (name === 0x813D) {
      this.max = value
    }
  }

  private put(face: number, level: number, width: number, height: number, depth: number, pixel: number, bytes = width * height * depth * pixel) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) {
      return
    }
    const key = level * 6 + face
    this.bytes += bytes - (this.images.get(key)?.bytes ?? 0)
    this.images.set(key, { width, height, depth, pixel, bytes })
  }

  image(target: number, level: number, width: number, height: number, depth: number, pixel: number, bytes?: number) {
    if (!this.immutable) {
      this.dirty = true
      this.put(bindingTarget(target) === cube ? target - firstFace : 0, level, width, height, depth, pixel, bytes)
    }
  }

  private chain(target: number, face: number, start: number, end: number, width: number, height: number, depth: number, pixel: number, format = 0) {
    for (let level = start; level <= end; level++) {
      const bytes = pixel ? width * height * pixel : blockBytes(format, width, height)
      this.put(face, level, width, height, depth, pixel, bytes * depth)
      if (width <= 1 && height <= 1 && (target !== volume || depth <= 1)) {
        break
      }
      width = Math.max(1, Math.floor(width / 2))
      height = Math.max(1, Math.floor(height / 2))
      if (target === volume) {
        depth = Math.max(1, Math.floor(depth / 2))
      }
    }
  }

  storage(target: number, levels: number, format: number, width: number, height: number, depth = 1) {
    if (this.immutable) {
      return
    }
    this.immutable = true
    this.images.clear()
    this.bytes = 0
    for (let face = 0; face < (target === cube ? 6 : 1); face++) {
      this.chain(target, face, 0, levels - 1, width, height, depth, pixelBytes(format), format)
    }
  }

  generate(target: number) {
    // 每帧重绘离屏附件后生成 mip 不会扩容；仅重新定义存储或范围才重算。
    if (this.immutable || !this.dirty) {
      return
    }
    this.dirty = false
    for (let face = 0; face < (target === cube ? 6 : 1); face++) {
      const source = this.images.get(this.base * 6 + face)
      if (source?.pixel && source.bytes) {
        this.chain(target, face, this.base, this.max, source.width, source.height, source.depth, source.pixel)
      }
    }
  }
}
