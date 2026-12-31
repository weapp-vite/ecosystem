import type { SdfGlyph2D, SdfShape } from '../studio/tiles/sdf'
import { sdfDistance, sdfShape } from '../studio/tiles/sdf'

interface Tile {
  key: string
  shape: SdfShape
  left: number
  top: number
  width: number
  height: number
  x: number
  y: number
}

interface Glyph {
  advance: number
  left: number
  top: number
  right: number
  bottom: number
  u0: number
  v0: number
  u1: number
  v1: number
}

// 按高度降序排架，末行与右侧不占用额外的空白纹理。
function pack(tiles: Tile[], rowWidth: number) {
  let width = 1
  let height = 1
  let x = 0
  let y = 0
  for (const tile of tiles) {
    if (x + tile.width > rowWidth) {
      x = 0
      y = height
    }
    tile.x = x
    tile.y = y
    x += tile.width
    width = Math.max(width, x)
    height = Math.max(height, y + tile.height)
  }
  return { width, height }
}

export function buildSdfAtlas(glyphs: Readonly<Record<string, SdfGlyph2D>>, radius: number, resolution: number, spread: number, maxPixels: number, limit: number) {
  const range = spread * resolution
  const stroke = radius * resolution
  if (!(radius > 0 && resolution > 0 && spread > 0 && range > 0 && stroke > 0 && Number.isFinite(range + stroke))
    || !Number.isSafeInteger(maxPixels) || maxPixels < 1 || !Number.isInteger(limit) || limit < 1) {
    throw new RangeError('Invalid SDF atlas options or texture limit')
  }
  const metrics = new Map<string, Glyph>()
  const tiles: Tile[] = []
  // 最外一圈为饱和距离，双线性过滤不会把相邻字形的边缘带入当前四边形。
  const padding = Math.ceil(range) + 1
  let area = 0
  let widest = 1
  for (const key of Object.keys(glyphs)) {
    if (!key || String.fromCodePoint(key.codePointAt(0)!) !== key) {
      throw new RangeError('Expected a single Unicode code point per SDF glyph')
    }
    const glyph = glyphs[key]!
    const shape = sdfShape(glyph, resolution, stroke)
    if (!shape.segments.length) {
      metrics.set(key, { advance: glyph.advance, left: 0, top: 0, right: 0, bottom: 0, u0: 0, v0: 0, u1: 0, v1: 0 })
      continue
    }
    const left = Math.floor(shape.left) - padding
    const top = Math.floor(shape.top) - padding
    const width = Math.ceil(shape.right) + padding - left
    const height = Math.ceil(shape.bottom) + padding - top
    area += width * height
    if (!Number.isSafeInteger(left) || !Number.isSafeInteger(top) || !(width > 0 && height > 0 && width <= limit && height <= limit) || area > maxPixels) {
      throw new RangeError('Invalid or oversized SDF atlas')
    }
    tiles.push({ key, shape, left, top, width, height, x: 0, y: 0 })
    widest = Math.max(widest, width)
  }
  if (!tiles.length && !metrics.size) {
    throw new RangeError('Expected at least one SDF glyph')
  }
  tiles.sort((a, b) => b.height - a.height)
  const rowWidth = Math.min(limit, Math.max(widest, Math.ceil(Math.sqrt(area))))
  let size = pack(tiles, rowWidth)
  if (rowWidth < limit && (size.height > limit || size.width * size.height > maxPixels)) {
    size = pack(tiles, limit)
  }
  const { width, height } = size
  if (height > limit || width * height > maxPixels) {
    throw new RangeError('SDF atlas exceeds texture or pixel budget')
  }

  // 使用两端都支持的 RGBA8，将归一化距离拆成 RG 两字节，线性采样后在片元中还原。
  const pixels = new Uint8Array(width * height * 4)
  for (const tile of tiles) {
    const { key, shape, left, top, x, y } = tile
    for (let j = 0; j < tile.height; j++) {
      let offset = ((y + j) * width + x) * 4
      for (let i = 0; i < tile.width; i++) {
        const distance = sdfDistance(shape.segments, left + i + 0.5, top + j + 0.5, stroke)
        const value = Math.round(Math.min(1, Math.max(0, 0.5 - distance / (2 * range))) * 65535)
        pixels[offset] = value >> 8
        pixels[offset + 1] = value & 255
        pixels[offset + 3] = 255
        offset += 4
      }
    }
    metrics.set(key, {
      advance: glyphs[key]!.advance,
      left: left / resolution,
      top: top / resolution,
      right: (left + tile.width) / resolution,
      bottom: (top + tile.height) / resolution,
      u0: x / width,
      v0: y / height,
      u1: (x + tile.width) / width,
      v1: (y + tile.height) / height,
    })
  }
  return { width, height, metrics, pixels }
}
