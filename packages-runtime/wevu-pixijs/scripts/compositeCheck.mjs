import assert from 'node:assert/strict'

export async function verifyComposite(page) {
  // 以直通颜色独立计算交叠区，避免把着色器的预乘公式复制成期望值。
  const blend = {
    multiply: (b, s) => b * s,
    screen: (b, s) => 1 - (1 - b) * (1 - s),
    overlay: (b, s) => b < 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s),
    darken: Math.min,
    lighten: Math.max,
    difference: (b, s) => Math.abs(b - s),
  }
  const base = [60, 180, 90, 170]
  const layer = [200, 50, 150, 204]
  const result = await page.evaluate(async ({ base, layer, modes }) => {
    const { createSpritePipeline2D, createWebGLRenderer2D, createMaskFilter2D, createBlendFilter2D } = await import('/effects.mjs')
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl', { antialias: false })
    const rgba = new Uint8Array(4)
    function pixel(x, y) {
      gl.readPixels(x, canvas.height - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
      return [...rgba]
    }
    function image(...colors) {
      return { width: colors.length, height: 1, pixels: new Uint8Array(colors.flat()) }
    }
    function rejects(fn, pattern) {
      try {
        fn()
        return false
      }
      catch (error) {
        return pattern ? pattern.test(error.message) : error instanceof RangeError
      }
    }
    const pipe = createSpritePipeline2D(canvas, { scaleMode: 'nearest' })
    pipe.resize(8, 6)
    const white = [255, 255, 255, 255]
    const input = pipe.createRenderTexture(8, 6)
    pipe.apply(pipe.createTexture(image(white)), [], input)
    const atlas = pipe.createTexture(image(white, [255, 0, 0, 128], [0, 255, 0, 255]))
    const transform = new Float32Array([0, 1, -1, 0, 5, 0])
    const frame = { x: 1, width: 2, height: 1 }
    const options = { transform, frame, rect: { x: 1, y: 1, width: 2, height: 1 } }
    const mask = createMaskFilter2D(atlas, options)
    const target = pipe.createRenderTexture(16, 12)
    pipe.apply(input, [mask], target)
    pipe.apply(target, [])
    const alpha = [pixel(3, 1), pixel(3, 2), pixel(4, 1)]
    transform[4]++
    options.channel = 'luminance'
    options.invert = true
    pipe.apply(input, [mask])
    const inverted = [pixel(4, 1), pixel(4, 2), pixel(3, 1)]
    const backdrop = pipe.createTexture(image(base))
    const top = pipe.createRenderTexture(1, 1)
    pipe.apply(pipe.createTexture(image(layer)), [], top)
    const mixed = modes.map((mode) => {
      pipe.apply(backdrop, [createBlendFilter2D(top, { mode, opacity: 0.5 })])
      return pixel(0, 0)
    })
    const pass = createBlendFilter2D(top, { mode: 'screen' })
    const feedback = rejects(() => pipe.apply(input, [pass], top), /feedback/)
    pipe.release(top)
    const released = rejects(() => pipe.apply(input, [pass]), /released/)
    frame.x++
    const outside = rejects(() => pipe.apply(input, [mask]))
    frame.x--
    const invalid = rejects(() => createMaskFilter2D(atlas, { transform: [1, 2, 2, 4, 0, 0] }))
      && rejects(() => createMaskFilter2D(atlas, { rect: { width: 0, height: 1 } }))
      && rejects(() => createBlendFilter2D(atlas, { mode: 'screen', opacity: 1.1 }))
      && rejects(() => createBlendFilter2D(atlas, { mode: 'constructor' }))
    const pipeError = gl.getError()
    const loss = gl.getExtension('WEBGL_lose_context')
    const event = name => new Promise(resolve => canvas.addEventListener(name, resolve, { once: true }))
    const lost = event('webglcontextlost')
    loss.loseContext()
    await lost
    const restored = event('webglcontextrestored')
    await new Promise(resolve => setTimeout(resolve, 0))
    loss.restoreContext()
    await restored
    pipe.apply(pipe.createTexture(image(white)), [], input)
    pipe.apply(input, [mask])
    const recovered = pixel(4, 1)
    pipe.dispose()

    const scene = createWebGLRenderer2D(canvas)
    scene.stage.rect({ width: 8, height: 6, color: '#fff' })
    const foreign = rejects(() => scene.render([mask]), /Foreign/)
    const sheet = scene.texture(image(white, [0, 255, 0, 255], [255, 0, 0, 255]))
    const filters = [
      createBlendFilter2D(sheet, { mode: 'multiply', frame: { x: 1, width: 1, height: 1 }, rect: { x: 1, y: 1, width: 6, height: 2 } }),
      createMaskFilter2D(scene.texture(image([0, 0, 0, 128]))),
    ]
    scene.render(filters)
    const edges = [pixel(1, 1), pixel(6, 2), pixel(7, 2)]
    scene.render()
    const idle = scene.stats.textures
    scene.render(filters)
    const reused = pixel(1, 1)
    scene.dispose()
    return { alpha, inverted, mixed, feedback, released, outside, invalid, pipeError, recovered, foreign, edges, idle, reused, error: gl.getError() }
  }, { base, layer, modes: Object.keys(blend) })
  const white = n => [n, n, n, n]
  assert.deepEqual(result.alpha, [white(128), white(255), white(0)])
  assert.deepEqual(result.inverted, [white(228), white(73), white(255)])
  assert.deepEqual(result.recovered, result.inverted[0])
  const a = base[3] / 255
  const b = layer[3] / 255 * 0.5
  Object.entries(blend).forEach(([mode, mix], i) => {
    const expected = base.slice(0, 3).map((v, j) => v * a * (1 - b) + layer[j] * b * (1 - a) + 255 * a * b * mix(v / 255, layer[j] / 255))
    expected.push(255 * (1 - (1 - a) * (1 - b)))
    result.mixed[i].forEach((value, j) => assert.ok(Math.abs(value - expected[j]) <= 1, `${mode}[${j}]: ${value} vs ${expected[j]}`))
  })
  for (const key of ['feedback', 'released', 'outside', 'invalid', 'foreign']) {
    assert.ok(result[key], key)
  }
  const green = [0, 128, 0, 128]
  assert.deepEqual(result.edges, [green, green, white(128)])
  assert.equal(result.idle, 1)
  assert.deepEqual(result.reused, green)
  assert.equal(result.pipeError, 0)
  assert.equal(result.error, 0)
}
