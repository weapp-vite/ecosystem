import assert from 'node:assert/strict'

export async function verifyVectorScene(page) {
  const result = await page.evaluate(async () => {
    const { createVectorFeature2D, createVectorPath2D, createWebGLRenderer2D } = await import('/effects.mjs')
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl', { antialias: false })
    const renderer = createWebGLRenderer2D(canvas, {
      features: [createVectorFeature2D()],
      scaleMode: 'nearest',
      maxRasterPixels: 0,
      capacity: 8,
      maxTextures: 2,
    })
    renderer.resize(80, 40, 1)
    const { stage } = renderer
    function pixel(x, y) {
      const rgba = new Uint8Array(4)
      gl.readPixels(x, 39 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
      return [...rgba]
    }
    const path = createVectorPath2D()
    path.rect(0, 0, 30, 28)
    path.rect(10, 8, 10, 12)
    const mirror = stage.group({ x: 30, scaleX: -1, clipRect: { x: 2, width: 26, height: 28 } })
    mirror.path(path, { fill: '#00f', stroke: '#f00', fillRule: 'evenodd', lineWidth: 2 })
    const polygon = stage.polygon([0, 0, 16, 0, 16, 4, 4, 4, 4, 16, 0, 16], { x: 34, color: '#0f0' })
    stage.rect({ x: 54, width: 20, height: 20, cornerRadius: 10, color: '#f0f' })
    const pixels = new Uint8Array(5 * 5 * 4).fill(255)
    pixels.set([255, 0, 0, 255], 0)
    pixels.set([0, 0, 255, 255], 16)
    pixels.set([0, 255, 0, 255], 80)
    stage.sprite({ width: 5, height: 5, pixels }, {
      x: 34,
      y: 22,
      width: 28,
      height: 16,
      scaleX: -1,
      anchorX: 1,
      slice: { left: 1, right: 1, top: 1, bottom: 1 },
    })
    renderer.render()
    const ring = [pixel(1, 14), pixel(3, 14), pixel(10, 14), pixel(15, 14)]
    const shapes = [pixel(36, 11), pixel(46, 11), pixel(54, 0), pixel(64, 10)]
    const slices = [pixel(34, 22), pixel(61, 22), pixel(61, 37), pixel(43, 30)]
    path.clear()
    path.arc(15, 14, 11, 0, Math.PI * 2)
    polygon.points[6] = polygon.points[8] = 14
    renderer.render()
    const edited = [pixel(15, 14), pixel(4, 14), pixel(46, 11)]
    mirror.y = 12
    renderer.render()
    const moved = [pixel(15, 12), pixel(15, 26), renderer.stats.rasterPixels]
    renderer.render()
    const idle = [renderer.stats.uploadedBytes, renderer.stats.rebuilt, pixel(15, 26)]
    renderer.dispose()
    return { idle, ring, shapes, slices, edited, moved, error: gl.getError() }
  })
  const empty = [0, 0, 0, 0]
  const red = [255, 0, 0, 255]
  const green = [0, 255, 0, 255]
  const blue = [0, 0, 255, 255]
  assert.deepEqual(result.ring, [empty, blue, red, empty])
  assert.deepEqual(result.shapes, [green, empty, empty, [255, 0, 255, 255]])
  assert.deepEqual(result.slices, [blue, red, green, [255, 255, 255, 255]])
  assert.deepEqual(result.edited, [blue, red, green])
  assert.deepEqual(result.moved, [empty, blue, 0])
  assert.deepEqual(result.idle, [0, 0, blue])
  assert.equal(result.error, 0)
}
