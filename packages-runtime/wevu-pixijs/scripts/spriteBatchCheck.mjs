import assert from 'node:assert/strict'

async function verifyPath(page, instanced) {
  const result = await page.evaluate(async (accelerated) => {
    const { createSpriteBatch2D, createInstancedSpriteBatch2D, createRenderer2D, sliceSpriteSheet } = await import('/2d.mjs')
    const create = accelerated ? createInstancedSpriteBatch2D : createSpriteBatch2D
    const { createRenderer3D } = await import('/3d.mjs')
    const sheet = document.createElement('canvas')
    sheet.width = 8
    sheet.height = 4
    const ink = sheet.getContext('2d')
    ink.fillStyle = '#f00'
    ink.fillRect(0, 0, 4, 4)
    ink.fillStyle = '#0f0'
    ink.fillRect(4, 0, 4, 2)
    ink.fillStyle = '#00f'
    ink.fillRect(4, 2, 4, 2)
    const [red, split] = sliceSpriteSheet(sheet, 2)
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl')
    let images = 0
    let draws = 0
    let stamp = 0
    const angle = gl.getExtension('ANGLE_instanced_arrays')
    const writes = []
    const submit = gl.bufferSubData.bind(gl)
    gl.bufferSubData = (target, offset, data) => {
      writes.push([offset, data.byteLength])
      submit(target, offset, data)
    }
    if (accelerated) {
      const render = angle.drawArraysInstancedANGLE.bind(angle)
      angle.drawArraysInstancedANGLE = (...args) => {
        draws++
        stamp += 3
        render(...args)
      }
    }
    const upload = gl.texImage2D.bind(gl)
    const draw = gl.drawElements.bind(gl)
    gl.texImage2D = (...args) => {
      images++
      upload(...args)
    }
    gl.drawElements = (...args) => {
      draws++
      stamp += 3
      draw(...args)
    }
    function rejects(fn) {
      try {
        fn()
        return false
      }
      catch {
        return true
      }
    }
    const limits = [0, 1.5, 16385].every(capacity => rejects(() => createSpriteBatch2D(canvas, sheet, { capacity })))
    const timings = []
    const originalNow = Object.getOwnPropertyDescriptor(performance, 'now')
    Object.defineProperty(performance, 'now', { configurable: true, value: () => stamp })
    const batch = create(canvas, sheet, {
      capacity: 3,
      scaleMode: 'nearest',
      onTiming: (pack, submit) => timings.push([pack, submit]),
    })
    if (originalNow) {
      Object.defineProperty(performance, 'now', originalNow)
    }
    else {
      Reflect.deleteProperty(performance, 'now')
    }
    batch.resize(12, 8, 2)
    if (batch.backend !== (accelerated ? 'instanced' : 'indexed')) {
      throw new Error(`Unexpected batch path: ${batch.backend}`)
    }
    draws = stamp = 0
    const exclusive = rejects(() => createRenderer3D(canvas)) && rejects(() => createSpriteBatch2D(canvas, sheet))
    const bounds = rejects(() => batch.add({ ...red.frame, x: 7 }))
    const pixel = new Uint8Array(4)
    function sample(x, y) {
      gl.readPixels(2 * x, 15 - 2 * y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return [...pixel]
    }
    const first = batch.add(red.frame)
    Object.defineProperty(first, 'x', {
      configurable: true,
      get() {
        stamp = 2
        return 0
      },
    })
    const middle = batch.add(red.frame)
    middle.x = 8
    middle.visible = false
    middle.anchorY = 1
    middle.scaleX = -1
    middle.width = 3
    middle.alpha = 0.1
    const top = batch.add(split.frame)
    top.alpha = 0.5
    const full = rejects(() => batch.add())
    batch.render()
    Object.defineProperty(first, 'x', { value: 0, writable: true })
    const mixed = sample(1, 1)
    const removed = batch.release(middle) && !batch.release(middle)
    const recycled = batch.add(split.frame)
    recycled.x = 8
    batch.render()
    const ordered = sample(1, 1)
    const reused = sample(11, 3)
    const stable = { draws, images, timings: timings.slice() }
    writes.length = 0
    first.x = 1
    batch.render()
    const moving = writes.splice(0)
    top.frame = red.frame
    batch.render()
    const swapped = sample(1, 1)
    const changedRange = writes.splice(0)
    first.visible = false
    top.frame = split.frame
    top.alpha = 1
    batch.render()
    const compacted = sample(1, 1)
    batch.clear()
    batch.render()
    const empty = sample(1, 1)
    const frame = { ...split.frame, resolution: 2, rotated: true, anchor: { x: 0.5, y: 0.5 }, trim: { offsetX: 2, offsetY: 2, originalWidth: 8, originalHeight: 8 } }
    const sprite = batch.add(frame)
    sprite.x = 6
    sprite.y = 4
    const reference = document.createElement('canvas')
    const renderer = createRenderer2D(reference, { scaleMode: 'nearest' })
    renderer.resize(12, 8, 2)
    const ref = renderer.stage.sprite(sheet, { frame, x: 6, y: 4 })
    function matches() {
      renderer.render()
      batch.render()
      const actual = new Uint8Array(24 * 16 * 4)
      gl.readPixels(0, 0, 24, 16, gl.RGBA, gl.UNSIGNED_BYTE, actual)
      const expected = reference.getContext('2d').getImageData(0, 0, 24, 16).data
      return actual.some(Boolean) && actual.every((v, i) => v === expected[(15 - Math.floor(i / 96)) * 96 + i % 96])
    }
    const packed = matches()
    sprite.rotation = ref.rotation = Math.PI / 2
    sprite.scaleX = ref.scaleX = -1
    const transformed = matches()
    sprite.rotation = ref.rotation = Math.PI * 20000 + Math.PI / 2
    const largeRotation = matches()
    batch.clear()
    batch.add(red.frame)
    ink.fillStyle = '#ff0'
    ink.fillRect(0, 0, 4, 4)
    batch.updateTexture()
    batch.render()
    const changed = sample(2, 2)
    const ext = gl.getExtension('WEBGL_lose_context')
    const lost = new Promise(resolve => canvas.addEventListener('webglcontextlost', resolve, { once: true }))
    ext.loseContext()
    await lost
    batch.render()
    const restored = new Promise(resolve => canvas.addEventListener('webglcontextrestored', resolve, { once: true }))
    requestAnimationFrame(() => ext.restoreContext())
    await restored
    batch.render()
    const recovered = sample(2, 2)
    const restoredPath = batch.backend
    const extraBuffers = accelerated ? [0, 3].map(i => gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING)) : []
    const restoredAngle = gl.getExtension('ANGLE_instanced_arrays')
    const program = gl.getParameter(gl.CURRENT_PROGRAM)
    const texture = gl.getParameter(gl.TEXTURE_BINDING_2D)
    const vertex = gl.getParameter(gl.ARRAY_BUFFER_BINDING)
    const index = gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING)
    sheet.width++
    const resized = rejects(batch.updateTexture)
    const error = gl.getError()
    batch.dispose()
    batch.dispose()
    const released = !gl.isTexture(texture) && !gl.isProgram(program) && !gl.isBuffer(vertex) && !gl.isBuffer(index)
      && extraBuffers.every(buffer => buffer && !gl.isBuffer(buffer))
      && (!accelerated || [1, 2, 3].every(i => gl.getVertexAttrib(i, restoredAngle.VERTEX_ATTRIB_ARRAY_DIVISOR_ANGLE) === 0))
    const retired = rejects(batch.render)
    createRenderer3D(canvas).dispose()
    return {
      limits,
      resized,
      released,
      exclusive,
      bounds,
      full,
      mixed,
      removed,
      ordered,
      reused,
      stable,
      empty,
      packed,
      transformed,
      largeRotation,
      changed,
      recovered,
      retired,
      error,
      pooled: recycled === middle && first === sprite,
      moving,
      changedRange,
      swapped,
      compacted,
      restoredPath,
    }
  }, instanced)
  assert.equal(result.restoredPath, instanced ? 'instanced' : 'indexed')
  assert.deepEqual(result.moving, [[0, instanced ? 96 : 240]])
  assert.deepEqual(result.changedRange, instanced ? [[16, 16], [0, 96]] : [[0, 240]])
  assert.deepEqual(result.swapped, [255, 0, 0, 255])
  assert.deepEqual(result.compacted, [0, 255, 0, 255])
  // 0.5 在 RGBA8 中位于两个量化级之间，各后端的混合舍入可能差 1。
  assert.ok(result.mixed[0] === 127 || result.mixed[0] === 128)
  assert.ok(result.mixed[1] === 127 || result.mixed[1] === 128)
  assert.deepEqual(result.mixed.slice(2), [0, 255])
  assert.deepEqual(result.ordered, result.mixed)
  assert.deepEqual(result.reused, [0, 0, 255, 255])
  assert.deepEqual(result.empty, [0, 0, 0, 0])
  assert.deepEqual(result.stable, { draws: 2, images: 1, timings: [[2, 3], [0, 3]] })
  assert.deepEqual(result.changed, [255, 255, 0, 255])
  assert.deepEqual(result.recovered, result.changed)
  assert.equal(result.error, 0)
  for (const name of ['limits', 'resized', 'released', 'exclusive', 'bounds', 'full', 'removed', 'packed', 'transformed', 'largeRotation', 'retired', 'pooled']) {
    assert.ok(result[name], name)
  }
}

export async function verifySpriteBatch(page) {
  await verifyPath(page, false)
  await verifyPath(page, true)
  const results = await page.evaluate(async () => {
    const { createInstancedSpriteBatch2D } = await import('/2d.mjs')
    const sheet = document.createElement('canvas')
    sheet.width = sheet.height = 1
    sheet.getContext('2d').fillRect(0, 0, 1, 1)
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl')
    const lookup = gl.getExtension.bind(gl)
    const angle = lookup('ANGLE_instanced_arrays')
    const partial = { vertexAttribDivisorANGLE: angle.vertexAttribDivisorANGLE.bind(angle) }
    const broken = {
      ...partial,
      drawArraysInstancedANGLE() {
        throw new Error('unsupported draw')
      },
    }
    return [null, partial, broken].map((extension) => {
      gl.getExtension = name => name === 'ANGLE_instanced_arrays' ? extension : lookup(name)
      const batch = createInstancedSpriteBatch2D(canvas, sheet, { capacity: 1 })
      batch.resize(1, 1)
      batch.add()
      batch.render()
      const pixel = new Uint8Array(4)
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      const result = [batch.backend, pixel[3], gl.getError()]
      batch.dispose()
      return result
    })
  })
  for (const result of results) {
    assert.deepEqual(result, ['indexed', 255, 0])
  }
  console.log('WebGL sprite batch: indexed, instanced, UV compaction, fallback, atlas parity and recovery passed')
}
