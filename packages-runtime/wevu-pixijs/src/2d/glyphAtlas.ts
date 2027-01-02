import type { CanvasTarget } from '../canvas'
import type { Pixels2D } from './effectSurface'
import type { Image2D } from './index'
import type { SceneFeature2D } from './sceneFeature'
import { sizeOffscreenCanvas } from '../canvas'
import { Text2D } from './index'
import { RepackScene } from './sceneFeature'

export interface GlyphAtlasOptions2D {
  /** 按物理像素创建独立、透明的 2D 画布；非浏览器宿主可通过 getImageData 提供像素。 */
  createCanvas: (width: number, height: number) => CanvasTarget | undefined
  /** 单页边长（物理像素），默认 512。 */
  size?: number
  /** 页数上限，默认 4。场景优先淘汰闲置页，碎片阻碍分配时重新排入当前文字。 */
  maxPages?: number
  /** 连续多少帧没有节点引用后释放整页，默认 120。 */
  idleFrames?: number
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
  /** 自重置以来淘汰的页数，含整理时退役的旧页。 */
  readonly evictions: number
  /** 自重置以来因图集碎片而重新排列可见文字的次数。 */
  readonly compactions: number
}

export interface GlyphAtlas2D extends SceneFeature2D {
  readonly stats: GlyphAtlasStats2D
  /** 放弃当前页而不擦除旧像素。已缓存的节点仍可引用旧页。 */
  reset: () => void
  dispose: () => void
}

interface Page {
  frame: number
  image: (CanvasTarget | Pixels2D) & { version: number }
  context: CanvasRenderingContext2D
  x: number
  y: number
  bottom: number
}

interface Glyph {
  page: Page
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

function hasInkBounds(metrics: TextMetrics) {
  return metrics.actualBoundingBoxRight + metrics.actualBoundingBoxLeft > 0 && metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent > 0
}

// 扫描覆盖率而非颜色：纯黑和仅有一阶抗锯齿的边缘也属于墨迹。
function cropInk(data: Uint8ClampedArray, width: number, height: number) {
  let x0 = width
  let y0 = height
  let x1 = -1
  let y1 = -1
  for (let row = 0; row < height; row++) {
    const offset = row * width * 4 + 3
    let left = 0
    while (left < width && !data[offset + left * 4]) {
      left++
    }
    if (left === width) {
      continue
    }
    let right = width - 1
    while (right > left && !data[offset + right * 4]) {
      right--
    }
    x0 = Math.min(x0, left)
    x1 = Math.max(x1, right)
    y0 = Math.min(y0, row)
    y1 = row
  }
  if (x1 < 0) {
    return
  }
  const x = Math.max(0, x0 - 1)
  const y = Math.max(0, y0 - 1)
  return { x, y, width: Math.min(width, x1 + 2) - x, height: Math.min(height, y1 + 2) - y }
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
 * 当前帧的文字整理后仍超出预算时抛出 RangeError。直接调用 build 时，未开始新帧的字形都视作在用。
 */
export function createGlyphAtlas2D({ createCanvas, size = 512, maxPages = 4, idleFrames = 120, pixelRatio = 1 }: GlyphAtlasOptions2D): GlyphAtlas2D {
  if (!Number.isSafeInteger(size) || size < 1 || !Number.isSafeInteger(maxPages) || maxPages < 1 || !Number.isFinite(pixelRatio) || pixelRatio <= 0) {
    throw new RangeError('Invalid glyph atlas size, page budget or pixel ratio')
  }
  if (!Number.isSafeInteger(idleFrames) || idleFrames < 1) {
    throw new RangeError('Invalid glyph atlas idle frame count')
  }
  const stats = { pages: 0, pixels: 0, glyphs: 0, hits: 0, evictions: 0, compactions: 0 }
  let frame = 0
  let pageLimit = maxPages
  let retained: ((image: Image2D) => boolean) | undefined
  let canCompact = false
  const pages: Page[] = []
  const allocated = new WeakSet<CanvasTarget>()
  // 空格只保留 advance，不占图集格子，也不向队列提交透明四边形。
  const styles = new Map<string, Map<string, Glyph | number>>()
  const run: (Glyph | number)[] = []
  const ends: number[] = []
  const widths: number[] = []
  const quad = new Float32Array(16)

  function retire(index: number, reuse = false) {
    const page = pages[index]!
    stats.evictions++
    for (const [style, glyphs] of styles) {
      let ink = false
      for (const [part, glyph] of glyphs) {
        if (typeof glyph !== 'number') {
          if (glyph.page === page) {
            glyphs.delete(part)
            stats.glyphs--
          }
          else {
            ink = true
          }
        }
      }
      if (!ink) {
        styles.delete(style)
      }
    }
    if (reuse) {
      // 场景已确认没有旧 UV。保留源图身份和递增版本，下一次上传可复用原 WebGLTexture。
      page.context.clearRect(0, 0, size, size)
      if ('pixels' in page.image) {
        page.image.pixels.fill(0)
      }
      page.x = page.y = page.bottom = 0
      return page
    }
    pages.splice(index, 1)
    stats.pages--
    stats.pixels -= size * size
  }

  // 同一页可能混有活字和旧字。只允许从含上帧字形的布局整理一次，绝不擦写仍被引用的画布。
  function compact(): never {
    canCompact = false
    stats.compactions++
    stats.evictions += pages.length
    pages.length = run.length = stats.pages = stats.pixels = stats.glyphs = 0
    styles.clear()
    throw new RepackScene('Glyph atlas page budget requires compaction')
  }

  function makeRoom() {
    let oldest = -1
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i]!
      if (page.frame !== frame && (oldest < 0 || page.frame < pages[oldest]!.frame) && !retained?.(page.image)) {
        oldest = i
      }
    }
    if (oldest >= 0) {
      return retire(oldest, !!retained)
    }
    if (canCompact) {
      compact()
    }
    if (pageLimit < maxPages) {
      throw new RangeError(`Glyph atlas texture budget exceeded (needs ${(pageLimit + 1) * size * size * 4} bytes)`)
    }
    throw new RangeError(`Glyph atlas page budget exceeded (${maxPages} × ${size}²)`)
  }

  function addPage() {
    if (pages.length === pageLimit) {
      const recycled = makeRoom()
      if (recycled) {
        return recycled
      }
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
    // 仅有 advance 时，画布是可清空的栅格化工作区，已排好的图集像素独立保存。
    const direct = !context.getImageData || (native && hasInkBounds(context.measureText('M')))
    const image = direct && Object.isExtensible(canvas) && !('version' in canvas)
      ? Object.assign(canvas, { version: 0 })
      : { width: size, height: size, version: 0, pixels: new Uint8Array(size * size * 4) }
    const page: Page = { frame, image, context, x: 0, y: 0, bottom: 0 }
    pages.push(page)
    stats.pages++
    stats.pixels += size * size
    return page
  }

  function paint(context: CanvasRenderingContext2D, text: string, color: string, x: number, y: number, left: number, top: number, width: number, height: number) {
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
    const measured = hasInkBounds(metrics)
    const em = measured ? 0 : Number.parseFloat(/[\d.]+px/u.exec(font)?.[0] ?? '16')
    const above = baseline === 'top' || baseline === 'hanging' ? 0.5 : baseline === 'middle' ? 1 : 1.5
    let left = -Math.ceil((measured ? metrics.actualBoundingBoxLeft : em / 2) * pixelRatio) - 1
    let top = -Math.ceil((measured ? metrics.actualBoundingBoxAscent : em * above) * pixelRatio) - 1
    const right = Math.ceil((measured ? metrics.actualBoundingBoxRight : metrics.width + em / 2) * pixelRatio) + 1
    const bottom = Math.ceil((measured ? metrics.actualBoundingBoxDescent : em * (2 - above)) * pixelRatio) + 1
    let width = right - left
    let height = bottom - top
    if (width > size || height > size) {
      throw new RangeError('Glyph exceeds atlas page size')
    }
    const sourceWidth = width
    let sourceX = 0
    let sourceY = 0
    let tile: ImageData | undefined
    if (!measured && 'pixels' in page.image) {
      // 仅在字形未命中时读取一次。保守尺寸只用于试画，不能让透明留白占满整页。
      measure.clearRect(0, 0, width, height)
      paint(measure, text, color, 0, 0, left, top, width, height)
      tile = measure.getImageData(0, 0, width, height)
      measure.clearRect(0, 0, width, height)
      const ink = cropInk(tile.data, width, height)
      if (!ink) {
        return metrics.width
      }
      sourceX = ink.x
      sourceY = ink.y
      width = ink.width
      height = ink.height
      left += sourceX
      top += sourceY
    }
    // 大字换页后，较小的字形仍可填入旧页的行尾和页底。
    let x = 0
    let y = 0
    for (let i = pages.length - 1; i >= 0; i--) {
      page = pages[i]!
      const wrap = page.x + width > size
      x = wrap ? 0 : page.x
      y = wrap ? page.bottom : page.y
      if (y + height <= size) {
        break
      }
      if (!i) {
        page = addPage()
        x = y = 0
      }
    }
    if (page.context !== measure) {
      page.context.font = font
      page.context.textBaseline = baseline
    }
    const { context, image } = page
    if (!tile) {
      paint(context, text, color, x, y, left, top, width, height)
    }
    if ('pixels' in image) {
      const { data } = tile ?? context.getImageData(x, y, width, height)
      const stride = tile ? sourceWidth : width
      let offset = (sourceY * stride + sourceX) * 4
      for (let row = 0; row < height; row++) {
        image.pixels.set(data.subarray(offset, offset + width * 4), ((y + row) * size + x) * 4)
        offset += stride * 4
      }
    }
    page.x = x + width + 1
    page.y = y
    page.bottom = Math.max(page.bottom, y + height + 1)
    image.version++
    stats.glyphs++
    return {
      page,
      advance: metrics.width,
      left: left / pixelRatio,
      top: top / pixelRatio,
      right: (left + width) / pixelRatio,
      bottom: (top + height) / pixelRatio,
      u0: x / size,
      v0: y / size,
      u1: (x + width) / size,
      v1: (y + height) / size,
    }
  }

  function reset() {
    retained = undefined
    canCompact = false
    stats.evictions = stats.compactions = 0
    styles.clear()
    pages.length = run.length = ends.length = widths.length = 0
    stats.pages = stats.pixels = stats.glyphs = stats.hits = 0
  }

  return {
    stats,
    reset,
    dispose: reset,
    begin(inUse, textureBytes = Infinity) {
      frame++
      retained = inUse
      canCompact = !!inUse && stats.glyphs > 0
      // 将受限场景的活字优先排入能同时驻留的页，不能仅因旧布局横跨多页就判定本帧超额。
      pageLimit = Math.max(1, Math.min(maxPages, Math.floor(textureBytes / (size * size * 4))))
      if (pages.length > pageLimit) {
        compact()
      }
    },
    end(used) {
      retained = undefined
      canCompact = false
      run.length = 0
      for (let i = pages.length - 1; i >= 0; i--) {
        const page = pages[i]!
        if (page.frame !== frame) {
          if (used(page.image)) {
            page.frame = frame
          }
          else if (frame - page.frame >= idleFrames) {
            retire(i)
          }
        }
      }
    },
    memoryPressure() {
      for (let i = pages.length - 1; i >= 0; i--) {
        if (pages[i]!.frame !== frame) {
          retire(i)
        }
      }
    },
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
            // 分配新页时可能恰好淘汰了本样式的最后一个字形。
            glyphs = styles.get(style)
            if (!glyphs) {
              glyphs = new Map()
              styles.set(style, glyphs)
            }
            glyphs.set(part, glyph)
          }
          if (typeof glyph !== 'number') {
            glyph.page.frame = frame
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
          emit(g.page.image, quad)
          x += g.advance
        }
      }
      return true
    },
  }
}
