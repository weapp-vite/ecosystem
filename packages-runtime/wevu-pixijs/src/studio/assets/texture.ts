/** 单层二维纹理；按行排列的非预乘 RGBA8。 */
export interface StudioImage {
  width: number
  height: number
  rgba: Uint8Array
}

/** 标准 BC 区块，按行排列，不含 DDS 或 KTX 容器头。 */
export interface StudioTexture {
  width: number
  height: number
  format: 'bc1' | 'bc3'
  blocks: Uint8Array
}

export function blockBytes(width: number, height: number, format: StudioTexture['format']) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width > 4096 || height > 4096) {
    throw new RangeError('Invalid BC texture dimensions (1–4096)')
  }
  if (format !== 'bc1' && format !== 'bc3') {
    throw new TypeError('Unsupported BC texture format')
  }
  return Math.ceil(width / 4) * Math.ceil(height / 4) * (format === 'bc1' ? 8 : 16)
}

function rgb565(data: Uint8Array, i: number) {
  return (Math.round(data[i] * 31 / 255) << 11) | (Math.round(data[i + 1] * 63 / 255) << 5) | Math.round(data[i + 2] * 31 / 255)
}

function expand565(color: number, palette: Uint8Array, i: number) {
  const r = color >>> 11
  const g = (color >>> 5) & 63
  const b = color & 31
  palette[i] = (r << 3) | (r >>> 2)
  palette[i + 1] = (g << 2) | (g >>> 4)
  palette[i + 2] = (b << 3) | (b >>> 2)
}

function colors(palette: Uint8Array, a: number, b: number, bc3: boolean) {
  expand565(a, palette, 0)
  expand565(b, palette, 3)
  for (let c = 0; c < 3; c++) {
    const p = palette[c]
    const q = palette[3 + c]
    palette[6 + c] = bc3 || a > b ? (2 * p + q) / 3 : (p + q) / 2
    palette[9 + c] = bc3 || a > b ? (p + 2 * q) / 3 : 0
  }
}

function alphas(palette: Uint8Array, a: number, b: number) {
  palette[0] = a
  palette[1] = b
  const steps = a > b ? 7 : 5
  for (let i = 1; i < steps; i++) {
    palette[i + 1] = ((steps - i) * a + i * b) / steps
  }
  if (steps === 5) {
    palette[6] = 0
    palette[7] = 255
  }
}

function distance(data: Uint8Array, i: number, palette: Uint8Array, j: number) {
  const r = data[i] - palette[j]
  const g = data[i + 1] - palette[j + 1]
  const b = data[i + 2] - palette[j + 2]
  return r * r + g * g + b * b
}

// 两次最远点搜索，避免 RGB 逐分量取极值产生块内不存在的颜色。
function farthest(data: Uint8Array, offsets: Uint32Array, from: number) {
  let index = from
  let best = 0
  for (let i = 0; i < 16; i++) {
    const error = distance(data, offsets[i], data, from)
    if (error > best) {
      best = error
      index = offsets[i]
    }
  }
  return index
}

function encodeAlpha(data: Uint8Array, offsets: Uint32Array, palette: Uint8Array, target: Uint8Array, start: number) {
  let lo = 255
  let hi = 0
  for (let i = 0; i < 16; i++) {
    const value = data[offsets[i] + 3]
    lo = Math.min(lo, value)
    hi = Math.max(hi, value)
  }
  target[start] = hi
  target[start + 1] = lo
  alphas(palette, hi, lo)
  // 每组 8 个像素占 24 位，不依赖 64 位整数。
  for (let group = 0; group < 2; group++) {
    let codes = 0
    for (let i = 0; i < 8; i++) {
      const value = data[offsets[group * 8 + i] + 3]
      let nearest = 0
      for (let j = 1; j < 8; j++) {
        if (Math.abs(value - palette[j]) < Math.abs(value - palette[nearest])) {
          nearest = j
        }
      }
      codes |= nearest << (3 * i)
    }
    const offset = start + 2 + group * 3
    target[offset] = codes
    target[offset + 1] = codes >>> 8
    target[offset + 2] = codes >>> 16
  }
}

/** 离线压缩单层 RGBA8，边界复制到 4×4；BC1 编码只接受不透明像素，透明图请用 BC3。 */
export function encodeStudioTexture(image: StudioImage, format: StudioTexture['format'] = 'bc3'): StudioTexture {
  const { width, height, rgba } = image
  const size = blockBytes(width, height, format)
  if (rgba.length !== width * height * 4) {
    throw new RangeError('Invalid RGBA8 length')
  }
  const blocks = new Uint8Array(size)
  const view = new DataView(blocks.buffer)
  const palette = new Uint8Array(12)
  const offsets = new Uint32Array(16)
  const bc3 = format === 'bc3'
  let start = 0
  for (let y = 0; y < height; y += 4) {
    for (let x = 0; x < width; x += 4) {
      for (let i = 0; i < 16; i++) {
        const pixel = Math.min(height - 1, y + (i >>> 2)) * width + Math.min(width - 1, x + (i & 3))
        offsets[i] = pixel * 4
        if (!bc3 && rgba[pixel * 4 + 3] !== 255) {
          throw new RangeError('BC1 encoder requires opaque pixels; use BC3 for alpha')
        }
      }
      if (bc3) {
        encodeAlpha(rgba, offsets, palette, blocks, start)
        start += 8
      }
      const first = farthest(rgba, offsets, offsets[0])
      const p = rgb565(rgba, first)
      const q = rgb565(rgba, farthest(rgba, offsets, first))
      const a = Math.max(p, q)
      const b = Math.min(p, q)
      colors(palette, a, b, bc3)
      let codes = 0
      for (let i = 0; i < 16; i++) {
        let best = Infinity
        let nearest = 0
        // 相同端点时 BC1 的第四个值为透明黑，不能用于不透明源图。
        for (let j = 0; j < (a === b ? 1 : 4); j++) {
          const error = distance(rgba, offsets[i], palette, j * 3)
          if (error < best) {
            nearest = j
            best = error
          }
        }
        codes |= nearest << (2 * i)
      }
      view.setUint16(start, a, true)
      view.setUint16(start + 2, b, true)
      view.setUint32(start + 4, codes, true)
      start += 8
    }
  }
  return { width, height, format, blocks }
}

/** 将标准 BC1（含一位透明）或 BC3 区块解码为 RGBA8，供无 S3TC 扩展的宿主上传。 */
export function decodeStudioTexture(texture: StudioTexture): StudioImage {
  const { width, height, format, blocks } = texture
  if (blocks.length !== blockBytes(width, height, format)) {
    throw new RangeError('Invalid BC block length')
  }
  const view = new DataView(blocks.buffer, blocks.byteOffset, blocks.byteLength)
  const rgba = new Uint8Array(width * height * 4)
  const rgb = new Uint8Array(12)
  const alpha = new Uint8Array(8)
  const bc3 = format === 'bc3'
  let start = 0
  for (let y = 0; y < height; y += 4) {
    for (let x = 0; x < width; x += 4) {
      if (bc3) {
        alphas(alpha, blocks[start], blocks[start + 1])
      }
      const color = start + (bc3 ? 8 : 0)
      const a = view.getUint16(color, true)
      const b = view.getUint16(color + 2, true)
      const codes = view.getUint32(color + 4, true)
      colors(rgb, a, b, bc3)
      for (let row = 0; row < 4 && y + row < height; row++) {
        const alphaCodes = bc3 ? view.getUint32(start + 2 + (row >>> 1) * 3, true) >>> ((row & 1) * 12) : 0
        for (let col = 0; col < 4 && x + col < width; col++) {
          const out = ((y + row) * width + x + col) * 4
          const index = (codes >>> (row * 8 + col * 2)) & 3
          rgba[out] = rgb[index * 3]
          rgba[out + 1] = rgb[index * 3 + 1]
          rgba[out + 2] = rgb[index * 3 + 2]
          rgba[out + 3] = bc3 ? alpha[(alphaCodes >>> (col * 3)) & 7] : a <= b && index === 3 ? 0 : 255
        }
      }
      start = color + 8
    }
  }
  return { width, height, rgba }
}
