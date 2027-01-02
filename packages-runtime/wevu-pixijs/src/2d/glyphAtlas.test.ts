import type { Pixels2D } from './effectSurface'
import type { SceneEmit2D } from './sceneFeature'
import { expect, it, vi } from 'vitest'
import { createGlyphAtlas2D } from './glyphAtlas'
import { Container2D, Text2D } from './index'

// 模拟不能添加属性的小游戏画布。每个字形有固定的墨迹尺寸和可辨识的首尾像素。
function host(widthOnly = false) {
  const painted: string[] = []
  const reads: number[][] = []
  function createCanvas(width: number, height: number) {
    const context = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      clearRect: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      scale: vi.fn(),
      measureText: () => widthOnly
        ? { width: 6 }
        : { width: 6, actualBoundingBoxLeft: 1, actualBoundingBoxRight: 5, actualBoundingBoxAscent: 5, actualBoundingBoxDescent: 1 },
      fillText: (value: string) => painted.push(value),
      getImageData(x: number, y: number, w: number, h: number) {
        reads.push([x, y, w, h])
        const data = new Uint8ClampedArray(w * h * 4)
        if (widthOnly) {
          // 左上仅有一个极浅的黑色像素，右下是不透明像素，四周留白。
          data[(w * 2 + 3) * 4 + 3] = 1
          data[((h - 3) * w + w - 3) * 4 + 3] = 255
        }
        else {
          data[0] = painted.length
          data[data.length - 1] = 255
        }
        return { data }
      },
    }
    return Object.freeze({ width, height, getContext: () => context })
  }
  const output: { image: Pixels2D & { version: number }, quad: number[] }[] = []
  const emit: SceneEmit2D = (source, vertices) => output.push({ image: source as Pixels2D & { version: number }, quad: Array.from(vertices) })
  return { createCanvas, emit, painted, reads, output }
}

it('reuses glyphs across lines and nodes while preserving bearings, fractional line spacing and alignment under a width limit', () => {
  const { createCanvas, emit, painted, output, reads } = host()
  const atlas = createGlyphAtlas2D({ createCanvas, size: 32, pixelRatio: 2 })
  const label = new Container2D().text('界界\r\n\n界', { lineHeight: 9.5, maxWidth: 6, align: 'center' })
  atlas.build(label, emit)
  expect(output[0].quad).toEqual([-3.75, -5.5, 0, 0, -0.25, -5.5, 14 / 32, 0, -0.25, 1.5, 14 / 32, 14 / 32, -3.75, 1.5, 0, 14 / 32])
  expect(output[1].quad[0]).toBe(-0.75)
  expect(output[2].quad.slice(0, 2)).toEqual([-4.5, 13.5])
  const next = new Container2D().text('界e\u0301\u{1F9D1}\u200D\u{1F680}', { align: 'end' })
  atlas.build(next, emit)
  expect(output[3].quad[0]).toBe(-19.5)
  expect(painted).toEqual(['界', 'e\u0301', '\u{1F9D1}\u200D\u{1F680}'])
  expect(reads).toEqual([[0, 0, 14, 14], [15, 0, 14, 14], [0, 15, 14, 14]])
  const { image } = output[0]
  expect(image).toBe(output[5].image)
  expect(image.version).toBe(3)
  expect(image.pixels[4 * 15]).toBe(2)
  expect(image.pixels[4 * 15 * 32]).toBe(3)
  expect(image.pixels[4 * (28 * 32 + 14) - 1]).toBe(255)
  expect(image.pixels[4 * (28 * 32 + 14)]).toBe(0)
  expect(atlas.stats).toMatchObject({ hits: 3, glyphs: 3, pages: 1, pixels: 1024 })
})

it('advances over whitespace without spending atlas capacity, and only breaks lines with explicit spacing', () => {
  const { createCanvas, emit, output, painted } = host()
  const atlas = createGlyphAtlas2D({ createCanvas, size: 8, maxPages: 1 })
  const label = new Text2D(' \n\t')
  atlas.build(label, emit)
  expect(atlas.stats.pages).toBe(0)
  label.text = 'A\n A'
  atlas.build(label, emit)
  expect(painted).toEqual(['A'])
  expect(output.map(({ quad }) => quad.slice(0, 2))).toEqual([[-2, -6], [16, -6]])
})

it('preserves old pages on exhaustion and reset, without emitting a partial label', () => {
  const { createCanvas, emit, output } = host()
  const atlas = createGlyphAtlas2D({ createCanvas, size: 8, maxPages: 2 })
  const label = new Text2D('AB')
  atlas.build(label, emit)
  const a = output[0].image
  const b = output[1].image
  expect(a).not.toBe(b)
  label.text = 'B\rA\nC'
  label.lineHeight = 10
  expect(() => atlas.build(label, emit)).toThrow(/page budget/)
  expect(output).toHaveLength(2)
  label.text = 'A'
  atlas.build(label, emit)
  expect(output[2].image).toBe(a)
  expect(a.version).toBe(1)
  atlas.reset()
  label.text = 'C'
  atlas.build(label, emit)
  expect(output[3].image).not.toBe(a)
  expect([a.pixels[0], b.pixels[0], output[3].image.pixels[0]]).toEqual([1, 2, 3])
  expect(atlas.stats.pages).toBe(1)
})

it('reuses only idle pages without overwriting cached or in-progress glyphs', () => {
  const { createCanvas, emit, output, painted } = host()
  const atlas = createGlyphAtlas2D({ createCanvas, size: 8, maxPages: 3, idleFrames: 2 })
  const label = new Text2D('ABC')
  atlas.build(label, emit)
  const [a, b, c] = output
  const cached = (image: unknown) => image === a.image
  atlas.begin!(cached)
  label.text = 'CDC'
  atlas.build(label, emit)
  atlas.end!(cached)
  expect(painted).toEqual(['A', 'B', 'C', 'D'])
  expect(output[3].image).toBe(c.image)
  expect(output[5].image).toBe(c.image)
  expect(output[4].image.pixels[0]).toBe(4)
  expect(output[4].image).toBe(b.image)
  expect(b.image.version).toBe(2)
  expect([a.image.pixels[0], c.image.pixels[0]]).toEqual([1, 3])
  expect(atlas.stats).toMatchObject({ pages: 3, pixels: 192, glyphs: 3, evictions: 1, compactions: 0 })
  atlas.begin!(cached)
  label.text = 'A'
  atlas.build(label, emit)
  atlas.end!(cached)
  expect(output[6].image).toBe(a.image)
  expect(atlas.stats.pages).toBe(3)
  atlas.begin!(cached)
  atlas.end!(cached)
  expect(atlas.stats).toMatchObject({ pages: 1, glyphs: 1, pixels: 64, evictions: 3 })
  atlas.begin!(cached)
  label.text = 'B'
  atlas.build(label, emit)
  atlas.end!(cached)
  expect(output[7].image).not.toBe(b.image)
  expect(output[7].image.pixels[0]).toBe(5)
  atlas.begin!(cached)
  atlas.end!(cached)
  atlas.memoryPressure!()
  expect(atlas.stats).toMatchObject({ pages: 1, glyphs: 1, evictions: 4 })
})

it('evicts the least recently referenced page and recreates a retired style for later hits', () => {
  const { createCanvas, emit, output, painted } = host()
  const atlas = createGlyphAtlas2D({ createCanvas, size: 8, maxPages: 2 })
  const label = new Text2D('A')
  atlas.build(label, emit)
  label.color = '#f00'
  label.text = 'B'
  atlas.build(label, emit)
  atlas.begin!()
  atlas.end!(image => image === output[0].image)
  atlas.begin!()
  label.text = 'CC'
  atlas.build(label, emit)
  expect(output[2].image).toBe(output[3].image)
  label.color = undefined
  label.text = 'A'
  atlas.build(label, emit)
  expect(output[4].image).toBe(output[0].image)
  expect(painted).toEqual(['A', 'B', 'C'])
})

it('lays out width-only hosts and keeps font, color and baseline variants distinct', () => {
  const { createCanvas, emit, output, painted } = host(true)
  const atlas = createGlyphAtlas2D({ createCanvas, size: 64 })
  const label = new Container2D().text(0, { font: 'bold 8px sans-serif', baseline: 'top' })
  atlas.build(label, emit)
  label.baseline = 'alphabetic'
  atlas.build(label, emit)
  label.color = '#f00'
  atlas.build(label, emit)
  label.font = '12px serif'
  atlas.build(label, emit)
  expect(painted).toEqual(['0', '0', '0', '0'])
  expect(output.map(({ quad }) => quad[1])).toEqual([-4, -12, -12, -18])
  expect(output[0].quad.slice(0, 2)).toEqual([-3, -4])
  expect(output[0].image.pixels[(64 + 1) * 4 + 3]).toBe(1)
  expect(output[0].image.pixels[(14 * 64 + 11) * 4 + 3]).toBe(255)
})

it('declines unsupported nodes and rejects invalid layout or oversize glyphs before painting', () => {
  const { createCanvas, emit, output, painted } = host()
  const atlas = createGlyphAtlas2D({ createCanvas, size: 7 })
  expect(atlas.build(new Container2D(), emit)).toBe(false)
  const label = new Text2D('A')
  label.color = {} as CanvasPattern
  expect(atlas.build(label, emit)).toBe(false)
  label.color = '#fff'
  label.lineHeight = 0
  expect(() => atlas.build(label, emit)).toThrow(/lineHeight/)
  label.lineHeight = undefined
  expect(() => atlas.build(label, emit)).toThrow(/page size/)
  expect(painted).toEqual([])
  expect(output).toEqual([])
})
