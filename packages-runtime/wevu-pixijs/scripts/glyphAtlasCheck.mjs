import assert from 'node:assert/strict'

export async function verifyGlyphAtlas(page) {
  const results = await page.evaluate(async () => {
    const { createGlyphAtlas2D, createWebGLRenderer2D } = await import('/effects.mjs')
    const width = 240
    const height = 128
    const font = 'bold 20px monospace'
    function bounds(data, stride, channel, flip = false) {
      const box = [Infinity, Infinity, -1, -1]
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + channel] < 128 || data[i + 3] < 128) {
          continue
        }
        const x = i / 4 % stride
        const row = Math.floor(i / 4 / stride)
        const y = flip ? height - row - 1 : row
        box[0] = Math.min(box[0], x)
        box[1] = Math.min(box[1], y)
        box[2] = Math.max(box[2], x)
        box[3] = Math.max(box[3], y)
      }
      return box
    }
    const reference = new OffscreenCanvas(width, height).getContext('2d')
    reference.scale(2, 2)
    reference.font = font
    reference.textAlign = 'center'
    reference.textBaseline = 'middle'
    reference.fillStyle = '#f00'
    reference.fillText('H', 32, 16)
    const ink = bounds(reference.getImageData(0, 0, width, height).data, width, 0)
    reference.fillText('H', 32, 44)
    reference.textAlign = 'right'
    reference.textBaseline = 'top'
    reference.fillStyle = '#0f0'
    reference.fillText('I', 98, 20)
    const expected = reference.getImageData(0, 0, width, height).data
    function draw(bytes) {
      const pages = []
      const atlas = createGlyphAtlas2D({
        size: 96,
        maxPages: 1,
        pixelRatio: 2,
        createCanvas(w, h) {
          const canvas = new OffscreenCanvas(w, h)
          pages.push(canvas)
          return bytes ? Object.freeze({ width: w, height: h, getContext: type => canvas.getContext(type) }) : canvas
        },
      })
      const canvas = document.createElement('canvas')
      const gl = canvas.getContext('webgl', { antialias: false })
      const renderer = createWebGLRenderer2D(canvas, { features: [atlas], maxRasterPixels: 0, scaleMode: 'nearest' })
      renderer.resize(width / 2, height / 2, 2)
      const group = renderer.stage.group()
      group.text('H\r\nH', { x: 32, y: 16, lineHeight: 28, font, color: '#f00', baseline: 'middle', align: 'center' })
      renderer.cache(group)
      renderer.render()
      const raw = pages[0].getContext('2d').getImageData(0, 0, 96, 96).data
      const tile = bounds(raw, 96, 0)
      const first = { ...atlas.stats }
      renderer.stage.text('I', { x: 98, y: 20, font, color: '#0f0', baseline: 'top', align: 'right' })
      renderer.render()
      const pixels = new Uint8Array(width * height * 4)
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      const layout = [0, 1].map((channel) => {
        const target = bounds(expected, width, channel)
        return bounds(pixels, width, channel, true).every((value, i) => Math.abs(value - target[i]) <= 1)
      })
      const result = {
        first,
        tile: [2, 3].every(i => Math.abs(tile[i] - tile[i - 2] - (ink[i] - ink[i - 2])) <= 1),
        layout,
        glyphs: atlas.stats.glyphs,
        draws: renderer.stats.draws,
        rasterized: renderer.stats.rasterized,
        pages: pages.length,
        error: gl.getError(),
      }
      renderer.dispose()
      return result
    }
    return [draw(false), draw(true)]
  })
  for (const result of results) {
    assert.deepEqual(result.first, { pages: 1, pixels: 96 * 96, glyphs: 1, hits: 1 })
    assert.equal(result.tile, true, 'atlas ink matches an independent Canvas glyph')
    assert.deepEqual(result.layout, [true, true], 'cached and appended glyphs retain color, baseline and alignment')
    assert.deepEqual([result.glyphs, result.draws, result.rasterized, result.pages, result.error], [2, 1, 0, 1, 0])
  }
}
