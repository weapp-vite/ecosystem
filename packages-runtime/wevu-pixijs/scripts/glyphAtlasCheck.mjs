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
    // 保留真实字体、光栅化和 WebGL，仅约束宿主能给出的文字度量。
    const frames = []
    function compactLabels(widthOnly, native) {
      const atlas = createGlyphAtlas2D({
        size: 96,
        maxPages: 3,
        idleFrames: 24,
        createCanvas(w, h) {
          const canvas = new OffscreenCanvas(w, h)
          const ctx = canvas.getContext('2d')
          if (widthOnly) {
            const measure = ctx.measureText.bind(ctx)
            ctx.measureText = text => ({ width: measure(text).width })
          }
          return native ? canvas : Object.freeze({ width: w, height: h, getContext: () => ctx })
        },
      })
      const canvas = document.createElement('canvas')
      const gl = canvas.getContext('webgl', { antialias: false })
      const renderer = createWebGLRenderer2D(canvas, { features: [atlas], maxRasterPixels: 0, scaleMode: 'nearest' })
      renderer.resize(384, 288, 1)
      const group = renderer.stage.group()
      group.text('TYPE / 01', { x: 26, y: 39, color: '#91ece0', font: 'bold 16px monospace' })
      const labels = Array.from({ length: 6 }, (_, i) => group.text('', {
        x: 77 + (i % 3) * 114,
        y: 129 + Math.floor(i / 3) * 96,
        align: 'center',
        font: 'bold 40px monospace',
        color: i % 2 ? '#ffd485' : '#c2fff0',
      }))
      renderer.cache(group)
      const pixels = new Uint8Array(384 * 288 * 4)
      let maxColorError = 0
      let maxAlphaError = 0
      let sample = 0
      for (let tick = 0; tick < 26; tick++) {
        for (const [i, node] of labels.entries()) {
          node.text = String.fromCharCode(65 + ((tick * 6 + i) % 26))
        }
        renderer.render()
        if (tick % 5 === 0) {
          gl.readPixels(0, 0, 384, 288, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
          if (!widthOnly) {
            if (!pixels.some((value, i) => i % 4 === 3 && value)) {
              throw new Error('Empty measured glyph reference')
            }
            frames.push(pixels.slice())
          }
          else {
            const reference = frames[sample++]
            for (let i = 0; i < pixels.length; i++) {
              const delta = Math.abs(reference[i] - pixels[i])
              if (i % 4 === 3) {
                maxAlphaError = Math.max(maxAlphaError, delta)
              }
              else {
                maxColorError = Math.max(maxColorError, delta)
              }
            }
          }
        }
      }
      const result = { maxColorError, maxAlphaError, evictions: atlas.stats.evictions, pages: atlas.stats.pages, error: gl.getError() }
      renderer.dispose()
      return result
    }
    // 用同一个真字形的不同颜色制造确定的空间压力，不依赖平台字体的具体墨迹宽度。
    reference.textAlign = 'left'
    const metrics = reference.measureText('H')
    const cell = 2 + Math.max(
      Math.ceil(metrics.actualBoundingBoxLeft) + Math.ceil(metrics.actualBoundingBoxRight),
      Math.ceil(metrics.actualBoundingBoxAscent) + Math.ceil(metrics.actualBoundingBoxDescent),
    )
    function rotate(compact, shrink = false) {
      const size = compact ? cell * 2 + 1 : cell
      let allocated = 0
      const atlas = createGlyphAtlas2D({
        size,
        maxPages: compact && !shrink ? 1 : 2,
        createCanvas(w, h) {
          allocated++
          return new OffscreenCanvas(w, h)
        },
      })
      const canvas = document.createElement('canvas')
      const gl = canvas.getContext('webgl', { antialias: false })
      const renderer = createWebGLRenderer2D(canvas, { features: [atlas], maxRasterPixels: 0, scaleMode: 'nearest' })
      renderer.resize(80, 32)
      const label = renderer.stage.text('H', { x: 12, y: 8, font, baseline: 'top', align: 'right' })
      // 动态节点先收集：此时后面的静态组尚未走缓存命中路径，也必须保护它的 UV。
      const fixed = renderer.stage.group()
      fixed.text('H', { x: 60, y: 8, font, color: '#f00', baseline: 'top', align: 'right' })
      renderer.cache(fixed)
      renderer.cache(renderer.stage)
      const pixels = new Uint8Array(80 * 32 * 4)
      const snapshot = []
      const stats = renderer.stats
      let valid = true
      let cached = true
      for (let i = 0; i < 16; i++) {
        if (shrink && atlas.stats.pages === 2) {
          renderer.setTextureBudget(size * size * 4)
        }
        const green = 128 + i * 8
        label.color = `rgb(0,${green},0)`
        renderer.render()
        gl.readPixels(0, 0, 80, 32, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        let ink = 0
        let dynamic = 0
        for (let j = 0; j < pixels.length; j += 4) {
          if (j / 4 % 80 < 40) {
            dynamic = Math.max(dynamic, pixels[j + 1])
          }
          else {
            if (!i) {
              snapshot[j] = pixels[j]
            }
            valid &&= pixels[j] === snapshot[j]
            ink = Math.max(ink, pixels[j])
          }
        }
        valid &&= ink === 255 && Math.abs(dynamic - green) <= 1 && stats.quads === 2
        if (i && !compact) {
          cached &&= stats.cached === 1 && stats.rebuilt === 1 && stats.uploads === 1
        }
      }
      const rotation = { valid, cached, allocated, ...atlas.stats }
      renderer.render()
      const warm = [stats.rebuilt, stats.uploads, stats.uploadedBytes]
      const checks = { rotation, warm }
      if (!compact) {
        label.visible = false
        renderer.render()
        const before = atlas.stats.pages
        renderer.memoryPressure()
        checks.idle = [before, atlas.stats.pages, stats.textureBytes]
        label.visible = true
        const sources = 2 * size * size * 4
        const scales = []
        for (const factor of [6, 4.5, 8]) {
          const budget = sources + 80 * 32 * factor
          renderer.setTextureBudget(budget)
          renderer.render([{ type: 'blur', radius: 3 }])
          gl.readPixels(0, 0, 80, 32, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
          scales.push([stats.filterScale, stats.textureBytes <= budget, pixels.some((v, i) => i % 4 === 0 && v > 32)])
        }
        checks.scales = scales
        renderer.memoryPressure()
        checks.pressure = [stats.textureBytes, stats.textures]
        renderer.render()
        checks.reused = [stats.rebuilt, stats.uploads, stats.uploadedBytes]
        const extra = renderer.stage.text('H', { x: 32, y: 8, font, baseline: 'top', color: '#00f' })
        const errors = []
        for (const kind of ['page', 'texture']) {
          if (kind === 'texture') {
            renderer.setTextureBudget(sources - 1)
          }
          try {
            renderer.render()
          }
          catch (error) {
            errors.push(error instanceof RangeError && error.message.includes(`${kind} budget`))
          }
          extra.visible = false
          renderer.setTextureBudget(sources)
          renderer.render()
          errors.push(stats.quads === 2 && stats.textureBytes === sources)
        }
        checks.errors = errors
      }
      renderer.dispose()
      checks.error = gl.getError()
      return checks
    }
    compactLabels(false, false)
    const packed = [compactLabels(true, false), compactLabels(true, true)]
    return { packed, layout: [draw(false), draw(true)], separate: rotate(false), shared: rotate(true), shrink: rotate(true, true), pageBytes: cell * cell * 4 }
  })
  for (const sample of results.packed) {
    assert.equal(sample.maxAlphaError, 0, 'coverage must match pixel for pixel through atlas turnover')
    // 抗锯齿边缘在预乘与非预乘 RGBA 之间转换时可能有 1 个量化单位的舍入差。
    assert.ok(sample.maxColorError <= 1, `glyph color error: ${sample.maxColorError}`)
    assert.ok(sample.evictions > 0 && sample.pages <= 3)
    assert.equal(sample.error, 0)
  }
  for (const result of results.layout) {
    assert.deepEqual(result.first, { pages: 1, pixels: 96 * 96, glyphs: 1, hits: 1, evictions: 0, compactions: 0 })
    assert.equal(result.tile, true, 'atlas ink matches an independent Canvas glyph')
    assert.deepEqual(result.layout, [true, true], 'cached and appended glyphs retain color, baseline and alignment')
    assert.deepEqual([result.glyphs, result.draws, result.rasterized, result.pages, result.error], [2, 1, 0, 1, 0])
  }
  const { separate, shared, shrink, pageBytes } = results
  for (const result of [separate, shared, shrink]) {
    assert.equal(result.rotation.valid, true, 'the moving palette changes but every cached red pixel is identical')
    assert.ok(result.rotation.evictions > 0)
    assert.deepEqual(result.warm, [0, 0, 0])
    assert.equal(result.error, 0)
  }
  assert.equal(separate.rotation.cached, true)
  assert.equal(separate.rotation.allocated, 2)
  assert.equal(separate.rotation.compactions, 0)
  assert.ok(shared.rotation.compactions > 0)
  assert.ok(shrink.rotation.compactions > 0)
  assert.equal(shrink.rotation.pages, 1)
  assert.deepEqual(separate.idle, [2, 1, pageBytes])
  assert.deepEqual(separate.scales, [[0.5, true, true], [0.25, true, true], [1, true, true]])
  assert.deepEqual(separate.pressure, [pageBytes * 2, 2])
  assert.deepEqual(separate.reused, [0, 0, 0])
  assert.deepEqual(separate.errors, [true, true, true, true])
}
