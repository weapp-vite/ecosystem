import type { CanvasTarget } from '../canvas'
import type { Pixels2D } from './effectSurface'
import type { SceneFeature2D } from './sceneFeature'
import { sizeOffscreenCanvas } from '../canvas'
import { Text2D } from './index'

export interface GlyphAtlasOptions2D {
  /** 按物理像素创建独立、透明的 2D 画布；非浏览器宿主可通过 getImageData 提供像素。 */
  createCanvas: (width: number, height: number) => CanvasTarget | undefined
  /** 单页边长（物理像素），默认 512。 */
  size?: number
  /** 页数上限，默认 4；已发出的字形不会被淘汰或搬移。 */
  maxPages?: number
  /** 每逻辑像素的采样数，默认 1。 */
  pixelRatio?: number
}

export interface GlyphAtlasStats2D {
  readonly pages: number
  /** 当前页占用的物理像素总数，包含留白。 */
  readonly pixels: number
  readonly glyphs: number
  /** 自上次重置以来，构建文本时命中已有字形的次数。 */
  readonly hits: number
}

export interface GlyphAtlas2D extends SceneFeature2D {
  readonly stats: GlyphAtlasStats2D
  /** 放弃当前页而不擦除旧像素。已缓存的节点仍可引用旧页。 */
  reset: () => void
  dispose: () => void
}

interface Page {
  image: (CanvasTarget | Pixels2D) & { version: number }
  context: CanvasRenderingContext2D
  x: number
  y: number
  bottom: number
}

interface Glyph {
  image: Page['image']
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

let segmenter: Intl.Segmenter | undefined

function* clusters(line: string) {
  if (!/[^\x20-\x7E\u3400-\u9FFF]/u.test(line)) {
    yield* line
  }
  else if (/[\u0590-\u0DFF\uFB1D-\uFDFF\uFE70-\uFEFC]/u.test(line)) {
    // 连写和双向排版不能分字交给宿主，否则上下文相关的字形和顺序会改变。
    yield line
  }
  else if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    segmenter ??= new Intl.Segmenter()
    for (const item of segmenter.segment(line)) {
      yield item.segment
    }
  }
  else {
    // 部分小游戏没有 Intl；保留代理对、常用组合标记、变体、肤色和连接序列。
    let part = ''
    for (const char of line) {
      const point = char.codePointAt(0)!
      const joins = point === 0x200D || part.endsWith('\u200D')
        || (point >= 0x300 && point <= 0x36F) || (point >= 0x20D0 && point <= 0x20FF)
        || (point >= 0xFE00 && point <= 0xFE0F) || (point >= 0x1F3FB && point <= 0x1F3FF)
        || (point >= 0xE0100 && point <= 0xE01EF)
      if (part && !joins) {
        yield part
        part = ''
      }
      part += char
    }
    if (part) {
      yield part
    }
  }
}

/**
 * 为单个 WebGL 场景按需栅格化 Text2D。相同字体、颜色和基线共享字形；渐变和图案交还场景处理。
 * 追加写入的页在预算耗尽时抛出 RangeError；切换场景或字体加载完成后可重置并重建节点缓存。
 */
export function createGlyphAtlas2D({ createCanvas, size = 512, maxPages = 4, pixelRatio = 1 }: GlyphAtlasOptions2D): GlyphAtlas2D {
  if (!Number.isSafeInteger(size) || size < 1 || !Number.isSafeInteger(maxPages) || maxPages < 1 || !Number.isFinite(pixelRatio) || pixelRatio <= 0) {
    throw new RangeError('Invalid glyph atlas size, page budget or pixel ratio')
  }
  const stats = { pages: 0, pixels: 0, glyphs: 0, hits: 0 }
  const pages: Page[] = []
  const allocated = new WeakSet<CanvasTarget>()
  // 空格只保留 advance，不占图集格子，也不向队列提交透明四边形。
  const styles = new Map<string, Map<string, Glyph | number>>()
  const run: (Glyph | number)[] = []
  const ends: number[] = []
  const widths: number[] = []
  const quad = new Float32Array(16)

  function addPage() {
    if (pages.length === maxPages) {
      throw new RangeError('Glyph atlas page budget exceeded')
    }
    const canvas = createCanvas(size, size)
    if (!canvas || allocated.has(canvas) || !sizeOffscreenCanvas(canvas, size, size)) {
      throw new Error('Glyph atlas requires a fresh offscreen canvas of the requested size')
    }
    const context = canvas.getContext('2d') as CanvasRenderingContext2D | null
    if (!context) {
      throw new Error('Glyph atlas requires a 2D context')
    }
    allocated.add(canvas)
    context.textAlign = 'left'
    // 微信的离屏画布可能不允许挂属性，或只能向 WebGL 上传字节数组。
    const native = (typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement)
      || (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas)
    const image = (native || !context.getImageData) && Object.isExtensible(canvas) && !('version' in canvas)
      ? Object.assign(canvas, { version: 0 })
      : { width: size, height: size, version: 0, pixels: new Uint8Array(size * size * 4) }
    const page: Page = { image, context, x: 0, y: 0, bottom: 0 }
    pages.push(page)
    stats.pages++
    stats.pixels += size * size
    return page
  }

  function rasterize(text: string, font: string, color: string, baseline: CanvasTextBaseline): Glyph | number {
    let page = pages[pages.length - 1] ?? addPage()
    const measure = page.context
    measure.font = font
    measure.textBaseline = baseline
    const metrics = measure.measureText(text)
    if (text === ' ' || text === '\u3000') {
      return metrics.width
    }
    // 微信部分版本只返回 advance，按基线预留字体上下伸出范围，仍由宿主定位笔画。
    const measured = metrics.actualBoundingBoxRight + metrics.actualBoundingBoxLeft > 0 && metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent > 0
    const em = measured ? 0 : Number.parseFloat(/[\d.]+px/u.exec(font)?.[0] ?? '16')
    const above = baseline === 'top' || baseline === 'hanging' ? 0.5 : baseline === 'middle' ? 1 : 1.5
    const left = -Math.ceil((measured ? metrics.actualBoundingBoxLeft : em / 2) * pixelRatio) - 1
    const top = -Math.ceil((measured ? metrics.actualBoundingBoxAscent : em * above) * pixelRatio) - 1
    const right = Math.ceil((measured ? metrics.actualBoundingBoxRight : metrics.width + em / 2) * pixelRatio) + 1
    const bottom = Math.ceil((measured ? metrics.actualBoundingBoxDescent : em * (2 - above)) * pixelRatio) + 1
    const width = right - left
    const height = bottom - top
    if (width > size || height > size) {
      throw new RangeError('Glyph exceeds atlas page size')
    }
    let x = page.x
    let y = page.y
    if (x + width > size) {
      x = 0
      y = page.bottom
    }
    if (y + height > size) {
      page = addPage()
      x = y = 0
      page.context.font = font
      page.context.textBaseline = baseline
    }
    const { context, image } = page
    context.save()
    try {
      // 限定写入范围，宿主度量误差也不能污染相邻字形。相邻格之间另留一像素给线性采样。
      context.beginPath()
      context.rect(x, y, width, height)
      context.clip()
      context.scale(pixelRatio, pixelRatio)
      context.fillStyle = color
      context.fillText(text, (x - left) / pixelRatio, (y - top) / pixelRatio)
    }
    finally {
      context.restore()
    }
    if ('pixels' in image) {
      const { data } = context.getImageData(x, y, width, height)
      const stride = width * 4
      for (let row = 0; row < height; row++) {
        image.pixels.set(data.subarray(row * stride, (row + 1) * stride), ((y + row) * size + x) * 4)
      }
    }
    page.x = x + width + 1
    page.y = y
    page.bottom = Math.max(page.bottom, y + height + 1)
    image.version++
    stats.glyphs++
    return {
      image,
      advance: metrics.width,
      left: left / pixelRatio,
      top: top / pixelRatio,
      right: right / pixelRatio,
      bottom: bottom / pixelRatio,
      u0: x / size,
      v0: y / size,
      u1: (x + width) / size,
      v1: (y + height) / size,
    }
  }

  function reset() {
    styles.clear()
    pages.length = run.length = ends.length = widths.length = 0
    stats.pages = stats.pixels = stats.glyphs = stats.hits = 0
  }

  return {
    stats,
    reset,
    dispose: reset,
    build(node, emit) {
      if (!(node instanceof Text2D)) {
        return false
      }
      if (node.text === '') {
        return true
      }
      const { lineHeight, maxWidth, font = '16px sans-serif', color = '#000', baseline = 'alphabetic', align } = node
      if (lineHeight !== undefined && (!Number.isFinite(lineHeight) || lineHeight <= 0)) {
        throw new RangeError('Text lineHeight must be positive and finite')
      }
      if (typeof color !== 'string') {
        return false
      }
      if (maxWidth !== undefined && !(maxWidth > 0)) {
        return true
      }
      const style = JSON.stringify([font, color, baseline])
      let glyphs = styles.get(style)
      const value = String(node.text)
      const lines = lineHeight === undefined ? [value] : value.split(/\r\n?|\n/u)
      run.length = 0
      // 整个节点都分配成功后才提交，避免中途超出页预算时留下半行几何。
      for (let i = 0; i < lines.length; i++) {
        let width = 0
        const line = lines[i].replace(/[\t\n\f\r]/gu, ' ')
        if (/^[ \u3000]*$/u.test(line)) {
          ends[i] = run.length
          widths[i] = 0
          continue
        }
        for (const part of clusters(line)) {
          let glyph = glyphs?.get(part)
          if (glyph !== undefined) {
            if (typeof glyph !== 'number') {
              stats.hits++
            }
          }
          else {
            glyph = rasterize(part, font, color, baseline)
            if (!glyphs) {
              glyphs = new Map()
              styles.set(style, glyphs)
            }
            glyphs.set(part, glyph)
          }
          run.push(glyph)
          width += typeof glyph === 'number' ? glyph : glyph.advance
        }
        widths[i] = width
        ends[i] = run.length
      }
      const anchor = align === 'center' ? 0.5 : align === 'end' || align === 'right' ? 1 : 0
      let index = 0
      for (let i = 0; i < lines.length; i++) {
        const width = widths[i]
        const scale = maxWidth !== undefined && width > maxWidth ? maxWidth / width : 1
        const y = i * (lineHeight ?? 0)
        let x = -anchor * width
        while (index < ends[i]) {
          const g = run[index++]
          if (typeof g === 'number') {
            x += g
            continue
          }
          quad[0] = quad[12] = (x + g.left) * scale
          quad[1] = quad[5] = y + g.top
          quad[4] = quad[8] = (x + g.right) * scale
          quad[9] = quad[13] = y + g.bottom
          quad[2] = quad[14] = g.u0
          quad[3] = quad[7] = g.v0
          quad[6] = quad[10] = g.u1
          quad[11] = quad[15] = g.v1
          emit(g.image, quad)
          x += g.advance
        }
      }
      return true
    },
  }
}
