import assert from 'node:assert/strict'

export async function verifyScenePipeline(page) {
  const result = await page.evaluate(async () => {
    const { createWebGLRenderer2D, createShaderFilter2D } = await import('/effects.mjs')
    const { Container2D } = await import('/2d.mjs')
    const stage = new Container2D()
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl', { antialias: false })
    const renderer = createWebGLRenderer2D(canvas, {
      stage,
      capacity: 8,
      maxRasterPixels: 128 * 96,
      maxTextures: 2,
      scaleMode: 'nearest',
      createCanvas: (width, height) => Object.assign(document.createElement('canvas'), { width, height }),
    })
    renderer.resize(64, 48, 2)
    function pixel(x, y) {
      const rgba = new Uint8Array(4)
      gl.readPixels(x * 2, 95 - y * 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
      return [...rgba]
    }
    const back = stage.group({ sortableChildren: true })
    const block = back.rect({ width: 64, height: 48, color: '#0000ff' })
    const hidden = back.rect({ x: -50, width: 4, height: 5, color: '#ff0' })
    const upper = stage.group({ x: 20, y: 18, scaleX: 2, rotation: Math.PI / 4, clipRect: { x: -5, y: -6, width: 10, height: 12 } })
    const image = { width: 1, height: 1, pixels: new Uint8Array([255, 0, 0, 255]) }
    const front = upper.sprite(image, { width: 44, height: 20, anchorX: 0.5, anchorY: 0.5, rotation: -Math.PI / 4 })
    renderer.cache(back)
    renderer.render()
    const first = { ...renderer.stats }
    const inside = pixel(20, 18)
    const outside = pixel(28, 14)
    const match = stage.hitTest(20, 18) === front && stage.hitTest(28, 14) === block
    renderer.render()
    const frozen = { ...renderer.stats }
    image.pixels.set([0, 255, 0, 255])
    renderer.invalidate(image)
    renderer.render()
    const updated = pixel(20, 18)
    const filter = createShaderFilter2D({ fragment: 'vec4 shadeColor(vec4 src) {return src.grba;}', padding: 0 })
    renderer.render([filter])
    const filtered = pixel(20, 18)
    back.removeChild(hidden)
    const overlay = back.rect({ width: 10, height: 10, color: '#fff', alpha: 0.5 })
    renderer.render()
    const half = pixel(4, 4)
    overlay.zIndex = -1
    renderer.render()
    const sorted = pixel(4, 4)
    stage.removeChild(upper)
    renderer.render()
    const retired = pixel(20, 18)
    const pages = renderer.stats.textures
    back.removeChild(overlay)
    const last = stage.rect({ width: 5, height: 5, color: '#f00' })
    renderer.render()
    last.x = 13
    renderer.render()
    const range = [renderer.stats.uploadedBytes, pixel(1, 1), pixel(14, 2)]
    const words = stage.group()
    words.text('A', { x: 8, y: 38, font: '26px monospace', color: '#fff' })
    renderer.cache(words)
    renderer.render()
    const bytes = new Uint8Array(128 * 96 * 4)
    gl.readPixels(0, 0, 128, 96, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
    const glyph = bytes.some((v, i) => i % 4 === 1 && v > 128)
    renderer.render()
    const stable = [renderer.stats.rasterized, renderer.stats.uploadedBytes]
    const eraser = stage.rect({ width: 10, height: 10, cornerRadius: 2, color: '#fff', blendMode: 'destination-out' })
    let overBudget = false
    try {
      renderer.render()
    }
    catch (error) {
      overBudget = error instanceof RangeError && /pixel budget/.test(error.message)
    }
    stage.removeChild(words)
    renderer.render()
    const erased = [pixel(5, 5), pixel(30, 40), renderer.stats.rasterPixels]
    stage.removeChild(eraser)
    renderer.render()
    const reclaimed = [pixel(5, 5), renderer.stats.rasterPixels, renderer.stats.textures]
    const group = stage.group({ x: 24, clipRect: { width: 5, height: 10 } })
    const tile = stage.rect({ width: 10, height: 10, color: '#f00' })
    renderer.render()
    const before = pixel(3, 3)
    group.addChild(tile)
    renderer.render()
    const attached = [before, pixel(3, 3), pixel(27, 3), pixel(31, 3), stage.hitTest(27, 3) === tile]
    const path = new Path2D()
    path.rect(10, 10, 20, 20)
    const isolated = new Container2D()
    isolated.path(path, { fill: '#f00', stroke: '#00f', lineWidth: 6, blendMode: 'destination-over' })
    stage.removeChild(back)
    stage.addChild(isolated)
    renderer.render()
    const behind = [pixel(11, 17), pixel(8, 17)]
    renderer.dispose()
    renderer.dispose()
    const again = createWebGLRenderer2D(canvas)
    again.stage.rect({ width: 128, height: 96, color: '#ff0' })
    again.render()
    const restored = pixel(10, 10)
    again.dispose()
    return { attached, behind, overBudget, erased, reclaimed, first, inside, outside, match, frozen, updated, filtered, half, sorted, retired, pages, range, glyph, stable, restored, error: gl.getError() }
  })
  const blue = [0, 0, 255, 255]
  const red = [255, 0, 0, 255]
  assert.equal(result.first.draws, 1)
  assert.equal(result.first.culled, 1)
  assert.equal(result.frozen.cached, 2)
  assert.equal(result.frozen.uploadedBytes, 0)
  assert.deepEqual(result.inside, red)
  assert.deepEqual(result.outside, blue)
  assert.equal(result.match, true)
  assert.deepEqual(result.updated, [0, 255, 0, 255])
  assert.deepEqual(result.filtered, red)
  assert.ok(Math.abs(result.half[0] - 128) <= 1 && result.half[1] === result.half[0] && result.half[2] === 255)
  assert.deepEqual(result.sorted, blue)
  assert.deepEqual(result.retired, blue)
  assert.equal(result.pages, 2)
  assert.deepEqual(result.range, [80, blue, red])
  assert.equal(result.glyph, true)
  assert.deepEqual(result.stable, [0, 0])
  assert.deepEqual(result.attached, [red, blue, red, blue, true])
  assert.deepEqual(result.behind, [red, blue])
  assert.equal(result.overBudget, true)
  assert.deepEqual(result.erased, [[0, 0, 0, 0], blue, 128 * 96])
  assert.deepEqual(result.reclaimed, [blue, 0, 2])
  assert.deepEqual(result.restored, [255, 255, 0, 255])
  assert.equal(result.error, 0)
}
