import assert from 'node:assert/strict'

async function verifyVfxTint(page) {
  const pixels = await page.evaluate(async () => {
    const { createVfxRenderer } = await import('/vfx.mjs')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 32
    const gl = canvas.getContext('webgl', { antialias: false })
    const ext = gl.getExtension('ANGLE_instanced_arrays')
    const renderer = createVfxRenderer(gl)
    const data = new Float32Array([8, 16, 20, 0, 1, 0, 0, 1, 24, 16, 20, 0, 0, 1, 0, 1])
    const frame = { width: 32, height: 32, frame: 0, data, count: 2, batches: [{ id: 'tint', shape: 'glow', blend: 'normal', start: 0, count: 2 }] }
    function sample() {
      // 上一个实例批次留下的颜色步长不应改变下一次逐顶点绘制。
      ext.vertexAttribDivisorANGLE(1, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      renderer.render(frame)
      const row = new Uint8Array(32 * 4)
      gl.readPixels(0, 15, 32, 1, gl.RGBA, gl.UNSIGNED_BYTE, row)
      return [row[32], row[33], row[96], row[97], gl.getError()]
    }
    try {
      return [sample(), sample()]
    }
    finally {
      renderer.dispose()
    }
  })
  assert.deepEqual(pixels, [[255, 0, 0, 255, 0], [255, 0, 0, 255, 0]])
}

export async function verifyParticles(page) {
  await verifyVfxTint(page)
  const results = await page.evaluate(async () => {
    const { createParticleBatch2D, sliceSpriteSheet } = await import('/2d.mjs')
    const sheet = document.createElement('canvas')
    sheet.width = 8
    sheet.height = 4
    const ctx = sheet.getContext('2d')
    ctx.fillStyle = '#f00'
    ctx.fillRect(0, 0, 4, 4)
    ctx.fillStyle = '#0f0'
    ctx.fillRect(4, 0, 4, 2)
    ctx.fillStyle = '#00f'
    ctx.fillRect(4, 2, 4, 2)
    const [red, split] = sliceSpriteSheet(sheet, 2)
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl')
    const upload = gl.bufferSubData.bind(gl)
    const lookup = gl.getExtension.bind(gl)
    const writes = []
    gl.bufferSubData = (target, offset, data) => {
      writes.push([offset, data.byteLength])
      upload(target, offset, data)
    }
    const pixel = new Uint8Array(4)
    function sample(x, y) {
      gl.readPixels(2 * x, 31 - 2 * y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return [...pixel]
    }
    const results = []
    for (const fallback of [false, true]) {
      gl.getExtension = name => fallback && name === 'ANGLE_instanced_arrays' ? null : lookup(name)
      const batch = createParticleBatch2D(canvas, sheet, { capacity: 4, scaleMode: 'nearest' })
      batch.resize(16, 16, 2)
      const backend = batch.backend
      const invalid = [
        () => { batch.count = 5 },
        () => batch.commit(1, 1),
        () => batch.setFrame(-1, red.frame),
        () => batch.setOrbit(0, 1, Number.NaN),
        () => { batch.time = Infinity },
      ].every((operation) => {
        try {
          operation()
          return false
        }
        catch (error) {
          return error instanceof RangeError
        }
      })
      batch.setFrame(0, red.frame, { anchorX: 0.5, anchorY: 0.5 })
      batch.x[0] = batch.y[0] = 8
      batch.setOrbit(0, 5, Math.PI / 2)
      batch.setFrame(1, { ...split.frame, rotated: true, trim: { originalWidth: 8, originalHeight: 8, offsetX: 2, offsetY: 2 }, resolution: 2 })
      batch.count = 4
      batch.alpha[2] = batch.alpha[3] = 0
      batch.render()
      const initial = [sample(13, 8), sample(1, 1), sample(2, 1)]
      writes.length = 0
      batch.time = 1
      batch.render()
      const orbit = [sample(13, 8), sample(8, 13)]
      const timeWrites = writes.splice(0)
      batch.x[1] = 5
      batch.commit(1, 1)
      batch.render()
      const moved = [sample(1, 1), sample(6, 1)]
      const partial = writes.splice(0)
      batch.setFrame(1, red.frame)
      batch.render()
      const updated = sample(6, 1)
      const staticWrites = writes.splice(0)
      batch.y[1] = 4
      batch.commitPositions()
      batch.render()
      const positionWrites = writes.splice(0)
      const translated = [sample(6, 1), sample(6, 5)]
      batch.alpha[1] = 0
      batch.commit(1, 1)
      batch.commitPositions()
      batch.render()
      const hidden = sample(6, 5)
      batch.alpha[1] = 1
      batch.y[1] = 0
      batch.commitPositions()
      batch.commit(1, 1)
      batch.render()
      const visible = sample(6, 1)
      batch.count = 0
      batch.render()
      const empty = sample(6, 1)
      batch.count = 2
      batch.render()
      writes.length = 0
      batch.x[1] = 6
      batch.commitPositions()
      batch.render()
      const shortWrites = writes.splice(0)
      const ext = gl.getExtension('WEBGL_lose_context')
      const lost = new Promise(resolve => canvas.addEventListener('webglcontextlost', resolve, { once: true }))
      ext.loseContext()
      await lost
      batch.x[1] = 10
      batch.commitPositions()
      const restored = new Promise(resolve => canvas.addEventListener('webglcontextrestored', resolve, { once: true }))
      requestAnimationFrame(() => ext.restoreContext())
      await restored
      batch.render()
      const recovered = [sample(8, 13), sample(11, 1), sample(6, 1)]
      const borrowed = batch.x
      batch.dispose()
      batch.dispose()
      const released = !batch.count && !batch.x.length && !batch.y.length && !batch.rotation.length && !batch.alpha.length && borrowed[1] === 10
      results.push({ backend, invalid, initial, orbit, timeWrites, moved, partial, updated, staticWrites, positionWrites, translated, hidden, visible, shortWrites, empty, recovered, released, error: gl.getError() })
    }
    return results
  })
  const red = [255, 0, 0, 255]
  const green = [0, 255, 0, 255]
  const blue = [0, 0, 255, 255]
  const clear = [0, 0, 0, 0]
  assert.deepEqual(results.map(r => r.backend), ['instanced', 'indexed'])
  for (const result of results) {
    assert.ok(result.invalid)
    assert.ok(result.released)
    assert.deepEqual(result.initial, [red, green, blue])
    assert.deepEqual(result.orbit, [clear, red])
    assert.deepEqual(result.moved, [clear, green])
    assert.deepEqual(result.updated, red)
    assert.deepEqual(result.translated, [clear, red])
    assert.deepEqual(result.hidden, clear)
    assert.deepEqual(result.visible, red)
    assert.deepEqual(result.empty, clear)
    assert.deepEqual(result.recovered, [red, red, clear])
    assert.equal(result.error, 0)
  }
  assert.deepEqual(results[0].timeWrites, [])
  assert.deepEqual(results[0].partial, [[4, 4], [20, 4], [36, 4], [52, 4]])
  assert.deepEqual(results[0].staticWrites, [[40, 40]])
  assert.deepEqual(results[0].positionWrites, [[0, 32]])
  assert.deepEqual(results[0].shortWrites, [[0, 8], [16, 8]])
  console.log('Particle planes: dirty ranges, atlas, GPU orbit, indexed fallback and restore passed')
}
