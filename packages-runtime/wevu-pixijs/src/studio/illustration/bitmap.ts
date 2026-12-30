import type { Image2D, Sprite2D, SpriteAtlasFrame2D } from '../../2d'
import { Container2D } from '../../2d'
import { integer, list, num, object } from './json'

export interface BitmapTextOptions2D {
  /** 相对原始位图的倍率。 */
  readonly scale?: number
  /** 字间附加距离，单位为原始像素，不计入行尾。 */
  readonly letterSpacing?: number
  /** 在最长行的前进宽度内对齐。 */
  readonly align?: 'left' | 'center' | 'right'
  /** 缺字时的替代码点，默认跳过并断开字偶。 */
  readonly fallback?: number
}

export interface BitmapText2D {
  readonly root: Container2D
  /** 只含实际着墨的精灵，按文本顺序排列。 */
  readonly glyphs: readonly Sprite2D[]
  readonly width: number
  readonly height: number
}

export interface BitmapFont2D {
  readonly lineHeight: number
  /** 按 Unicode 码点排版，支持 CR、LF、CRLF 和空行。把 root 挂到二维舞台即可绘制。 */
  readonly layout: (text: string, options?: BitmapTextOptions2D) => BitmapText2D
}

interface Glyph extends SpriteAtlasFrame2D {
  id: number
  x: number
  y: number
  advance: number
}

const unicodeRange = 0x110000

function code(value: unknown) {
  const id = integer(value)
  if (id >= unicodeRange) {
    throw new RangeError('Invalid BMFont code point')
  }
  return id
}

/** 解析 BMFont JSON。图页按 page 编号传入，图片由调用方解码、持有。 */
export function createBitmapFont2D(data: unknown, pages: readonly Image2D[]): BitmapFont2D {
  const font = object(data)
  const lineHeight = integer(object(font.common).lineHeight, 1)
  const chars = new Map<number, Glyph>()
  const pairs = new Map<number, number>()
  for (const c of list(font.chars)) {
    const id = code(c.id)
    const image = pages[integer(c.page === undefined ? 0 : c.page)]
    const frame = { x: integer(c.x), y: integer(c.y), width: integer(c.width), height: integer(c.height) }
    if (!image || !(frame.x + frame.width <= image.width && frame.y + frame.height <= image.height) || chars.has(id)) {
      throw new RangeError(`Invalid BMFont glyph or page: ${id}`)
    }
    chars.set(id, { id, image, frame, x: num(c.xoffset, 0), y: num(c.yoffset, 0), advance: num(c.xadvance) })
  }
  if (!chars.size) {
    throw new RangeError('Missing BMFont characters')
  }
  for (const pair of list(font.kernings)) {
    pairs.set(code(pair.first) * unicodeRange + code(pair.second), num(pair.amount))
  }
  return {
    lineHeight,
    layout(text, { scale = 1, letterSpacing = 0, align = 'left', fallback } = {}) {
      const replacement = fallback === undefined ? undefined : chars.get(code(fallback))
      if (!(num(scale) > 0) || (fallback !== undefined && !replacement)) {
        throw new RangeError('Invalid bitmap text scale or fallback')
      }
      num(letterSpacing)
      const root = new Container2D()
      const glyphs: Sprite2D[] = []
      const lines = text.split(/\r\n|[\r\n]/)
      const rows: Container2D[] = []
      let width = 0
      for (let i = 0; i < lines.length; i++) {
        const row = root.group({ y: i * lineHeight * scale, scaleX: scale, scaleY: scale })
        let x = 0
        let previous: number | undefined
        for (const char of lines[i]!) {
          const glyph = chars.get(char.codePointAt(0)!) ?? replacement
          if (!glyph) {
            previous = undefined
            continue
          }
          if (previous !== undefined) {
            x += letterSpacing + (pairs.get(previous * unicodeRange + glyph.id) ?? 0)
          }
          const { image, frame } = glyph
          if (frame.width && frame.height) {
            glyphs.push(row.sprite(image, { frame, x: x + glyph.x, y: glyph.y }))
          }
          x += glyph.advance
          previous = glyph.id
        }
        width = Math.max(width, x * scale)
        if (align !== 'left') {
          row.x = x * scale
          rows.push(row)
        }
      }
      for (const row of rows) {
        row.x = (width - row.x) * (align === 'center' ? 0.5 : 1)
      }
      return { root, glyphs, width, height: lines.length * lineHeight * scale }
    },
  }
}
