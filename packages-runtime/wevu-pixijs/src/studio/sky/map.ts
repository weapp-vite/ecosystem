import type { PbrTexture } from '../light'

/** 等距柱状全景图：首行朝 +Y，中心朝 +X，右侧四分之一朝 +Z。RGBA8 为 sRGB（忽略透明度），RGB32F 为线性辐亮度。 */
export interface SkyPanorama {
  width: number
  height: number
  pixels: Uint8Array | Float32Array
}

/** 可跨渲染器共享的只读环境图集。换图时将旧图传给 renderer.release。 */
export interface SkyMap extends PbrTexture {
  readonly sourceHeight: number
  readonly peak: number
}

export const filterWidth = 64
export const filterHeight = 32
export const roughSteps = 4

function linear(byte: number) {
  const c = byte / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** 一次性生成原图、四档 GGX 预滤波和余弦加权漫反射；不依赖浮点纹理或显式 LOD 扩展。 */
export function createSkyMap({ width, height, pixels }: SkyPanorama): SkyMap {
  const hdr = pixels instanceof Float32Array
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
    || pixels.length !== width * height * (hdr ? 3 : 4)) {
    throw new RangeError('Expected an RGB32F or RGBA8 panorama')
  }
  const input = hdr ? pixels : new Float32Array(width * height * 3)
  let peak = 0
  if (hdr) {
    for (const value of input) {
      if (!(value >= 0 && Number.isFinite(value))) {
        throw new RangeError('Invalid sky radiance')
      }
      peak = Math.max(peak, value)
    }
  }
  else {
    peak = 1
    for (let i = 0, j = 0; i < pixels.length; i += 4, j += 3) {
      input[j] = linear(pixels[i]!)
      input[j + 1] = linear(pixels[i + 1]!)
      input[j + 2] = linear(pixels[i + 2]!)
    }
  }
  const w = Math.min(width, filterWidth)
  const h = Math.min(height, filterHeight)
  const stride = width + 2
  const rows = height + h * (roughSteps + 1)
  const atlas = new Uint8Array(stride * rows * 4)
  const scale = 255 / Math.sqrt(peak || 1)
  // 左右各复制一列，让 NPOT 的 CLAMP_TO_EDGE 也能在经线处连续双线性采样。
  function store(row: number, size: number, data: Float32Array | Float64Array, offset: number, total: number) {
    const start = row * stride * 4
    const end = start + size * 4
    for (let j = start + 4; j <= end; j += 4) {
      for (let c = 0; c < 3; c++) {
        atlas[j + c] = Math.round(scale * Math.sqrt(data[offset++]! / total))
      }
      atlas[j + 3] = 255
    }
    atlas.copyWithin(start, end, end + 4)
    atlas.copyWithin(end + 4, start + 4, start + 8)
  }
  for (let y = 0; y < height; y++) {
    store(y, width, input, y * width * 3, 1)
  }
  // 同一纬度上的卷积核只相差经度平移，球面反投影与三角函数每行每个采样点只算一次。
  const sums = new Float64Array(w * 3)
  for (let level = 1; level <= roughSteps + 1; level++) {
    const diffuse = level > roughSteps
    const samples = diffuse ? 256 : 128
    const a2 = (level / roughSteps) ** 4
    for (let y = 0; y < h; y++) {
      const latitude = (0.5 - (y + 0.5) / h) * Math.PI
      const sin = Math.sin(latitude)
      const cos = Math.cos(latitude)
      sums.fill(0)
      let total = 0
      for (let s = 0; s < samples; s++) {
        const t = (s + 0.5) / samples
        // GGX 以 N=V 采样半程向量，N·L = 2(N·H)² - 1。漫反射直接采样余弦半球。
        const nl = diffuse ? Math.sqrt(1 - t) : 2 * (1 - t) / (1 + (a2 - 1) * t) - 1
        if (nl <= 0) {
          break
        }
        const weight = diffuse ? 1 : nl
        const tangent = Math.sqrt(1 - nl * nl)
        const phi = s * 2.399963229728653
        const north = tangent * Math.cos(phi)
        const east = tangent * Math.sin(phi)
        const offset = Math.atan2(east, cos * nl - sin * north) / (2 * Math.PI)
        const v = Math.acos(Math.max(-1, Math.min(1, sin * nl + cos * north))) / Math.PI
        const py = Math.max(0, Math.min(height - 1, v * height - 0.5))
        const top = Math.floor(py)
        const dy = top + 1 < height ? width * 3 : 0
        const fy = py - top
        total += weight
        for (let x = 0; x < w; x++) {
          const px = ((x + 0.5) / w + offset) * width - 0.5
          const left = Math.floor(px)
          const fx = px - left
          const i = (left + width) % width
          const j = (i + 1) % width
          for (let c = 0; c < 3; c++) {
            const a = (top * width + i) * 3 + c
            const b = (top * width + j) * 3 + c
            const upper = input[a]! * (1 - fx) + input[b]! * fx
            const lower = input[a + dy]! * (1 - fx) + input[b + dy]! * fx
            sums[x * 3 + c]! += (upper * (1 - fy) + lower * fy) * weight
          }
        }
      }
      store(height + (level - 1) * h + y, w, sums, 0, total)
    }
  }
  return { width: stride, height: rows, pixels: atlas, peak, sourceHeight: height }
}
