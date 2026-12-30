/** 字形单位下的水平步进与笔画。每笔为 x、y 交替的折线，单个点画圆，空数组表示空格。 */
export interface SdfGlyph2D {
  readonly advance: number
  readonly strokes: readonly (readonly number[])[]
}

type SdfContext = Pick<CanvasRenderingContext2D, 'fillRect' | 'globalAlpha'>

export interface SdfFont2D {
  /** 按 Unicode 码点绘制单行文字，沿用当前填充样式和透明度，返回水平步进总像素数。 */
  readonly draw: (context: SdfContext, text: string, x: number, y: number) => number
}

interface SdfBitmap {
  advance: number
  spans: number[][]
}

interface Segment {
  x: number
  y: number
  dx: number
  dy: number
  inverseLengthSquared: number
}

export interface SdfShape {
  segments: Segment[]
  advance: number
  left: number
  right: number
  top: number
  bottom: number
}

const levels = 16

// 到各笔画中心线段的最短距离减去半径；内部为负，圆形端点也参与距离计算。
export function sdfDistance(segments: Segment[], x: number, y: number, radius: number) {
  let squared = Infinity
  for (const segment of segments) {
    const px = x - segment.x
    const py = y - segment.y
    const t = Math.max(0, Math.min(1, (px * segment.dx + py * segment.dy) * segment.inverseLengthSquared))
    const dx = px - segment.dx * t
    const dy = py - segment.dy * t
    squared = Math.min(squared, dx * dx + dy * dy)
  }
  return Math.sqrt(squared) - radius
}

function coverage(segments: Segment[], x: number, y: number, radius: number) {
  const alpha = Math.min(1, Math.max(0, 0.5 - sdfDistance(segments, x, y, radius)))
  return Math.round(alpha * alpha * (3 - 2 * alpha) * levels)
}

export function sdfShape(glyph: SdfGlyph2D, scale: number, radius: number): SdfShape {
  const segments: Segment[] = []
  let left = Infinity
  let right = -Infinity
  let top = Infinity
  let bottom = -Infinity
  for (const stroke of glyph.strokes) {
    if (stroke.length < 2 || stroke.length % 2) {
      throw new RangeError('SDF strokes need coordinate pairs')
    }
    let x = stroke[0] * scale
    let y = stroke[1] * scale
    for (let i = 0; i < stroke.length; i += 2) {
      const nextX = stroke[i] * scale
      const nextY = stroke[i + 1] * scale
      left = Math.min(left, nextX - radius)
      right = Math.max(right, nextX + radius)
      top = Math.min(top, nextY - radius)
      bottom = Math.max(bottom, nextY + radius)
      if (i > 0 || stroke.length === 2) {
        const dx = nextX - x
        const dy = nextY - y
        const lengthSquared = dx * dx + dy * dy
        segments.push({ x, y, dx, dy, inverseLengthSquared: lengthSquared ? 1 / lengthSquared : 0 })
      }
      x = nextX
      y = nextY
    }
  }
  const advance = glyph.advance * scale
  if (!Number.isFinite(advance) || advance < 0) {
    throw new RangeError('Invalid SDF glyph advance')
  }
  return { segments, advance, left, right, top, bottom }
}

function rasterize(glyph: SdfGlyph2D, scale: number, radius: number): SdfBitmap {
  const { segments, advance, left, right, top, bottom } = sdfShape(glyph, scale, radius)
  // 仅首次遇到该字形时按像素中心采样；同透明度的连续水平像素合并成一条。
  const spans: number[][] = []
  if (segments.length) {
    const x0 = Math.floor(left)
    const x1 = Math.ceil(right)
    const y0 = Math.floor(top)
    const y1 = Math.ceil(bottom)
    if (![x0, x1, y0, y1].every(Number.isSafeInteger) || (x1 - x0) * (y1 - y0) > 16777216) {
      throw new RangeError('Invalid or oversized SDF glyph')
    }
    for (let y = y0; y < y1; y++) {
      let start = x0
      let previous = 0
      for (let x = x0; x <= x1; x++) {
        const current = x === x1 ? 0 : coverage(segments, x + 0.5, y + 0.5, radius)
        if (current !== previous) {
          if (previous) {
            const bucket = spans[previous] ??= []
            bucket.push(start, y, x - start)
          }
          start = x
          previous = current
        }
      }
    }
  }
  return { advance, spans }
}

/** 解析式单线字体。scale 为每字形单位的像素数，radius 为字形单位下的笔画半径。按目标字号创建并复用。 */
export function createSdfFont2D(glyphs: Readonly<Record<string, SdfGlyph2D>>, scale: number, radius: number): SdfFont2D {
  if (!(scale > 0 && radius > 0 && Number.isFinite(scale * radius))) {
    throw new RangeError('Invalid SDF font scale or radius')
  }
  const cache = new Map<string, SdfBitmap>()
  return {
    draw(context, text, x, y) {
      const alpha = context.globalAlpha
      let width = 0
      try {
        for (const character of text) {
          let bitmap = cache.get(character)
          if (!bitmap) {
            const glyph = glyphs[character]
            if (!glyph) {
              throw new RangeError(`Missing SDF glyph: ${character}`)
            }
            bitmap = rasterize(glyph, scale, radius * scale)
            cache.set(character, bitmap)
          }
          for (let level = 1; level <= levels; level++) {
            const spans = bitmap.spans[level]
            if (spans) {
              context.globalAlpha = alpha * level / levels
              for (let i = 0; i < spans.length; i += 3) {
                context.fillRect(x + width + spans[i], y + spans[i + 1], spans[i + 2], 1)
              }
            }
          }
          width += bitmap.advance
        }
      }
      finally {
        context.globalAlpha = alpha
      }
      return width
    },
  }
}
