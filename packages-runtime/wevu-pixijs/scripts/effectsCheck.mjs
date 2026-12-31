import assert from 'node:assert/strict'

async function verifyRegions(page) {
  for (const fallback of [false, true]) {
    const r = await page.evaluate(async (readback) => {
      const { createSpritePipeline2D, createEffectRegion2D, createShaderFilter2D } = await import('/effects.mjs')
      const canvas = document.createElement('canvas')
      const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: false })
      if (readback) {
        gl.framebufferTexture2D = undefined
      }
      const p = createSpritePipeline2D(canvas, { allowReadback: true })
      const w = 91
      const h = 73
      p.resize(w, h)
      const pixels = new Uint8Array(w * h * 4)
      function square(x, y, size, value) {
        for (let j = 0; j < size; j++) {
          for (let i = 0; i < size; i++) {
            pixels.set(value, ((y + j) * w + x + i) * 4)
          }
        }
      }
      function read(texture) {
        if (texture) {
          p.apply(texture, [])
        }
        const bytes = new Uint8Array(w * h * 4)
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
        return bytes
      }
      function sample(bytes, x, y) {
        const pos = ((h - y - 1) * w + x) * 4
        return Array.from(bytes.subarray(pos, pos + 4))
      }
      const red = [255, 0, 0, 255]
      const cyan = [0, 255, 255, 255]
      square(9, 13, 10, red)
      square(55, 50, 11, cyan)
      const src = p.createTexture({ width: w, height: h, pixels })
      const base = p.createRenderTexture(w, h)
      const dst = p.createRenderTexture(w, h)
      const ref = p.createRenderTexture(w, h)
      const area = createEffectRegion2D({ x: 12, y: 10, width: 22, height: 21 })
      const green = { type: 'colorMatrix', matrix: [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0] }
      p.apply(src, [green], dst, { area })
      const local = read(dst)
      p.apply(src, [green], undefined, { area })
      const screen = read()
      const same = (a, b) => a.every((value, i) => Math.abs(value - b[i]) <= 1)
      const dot = p.createTexture({ width: 1, height: 1, pixels: new Uint8Array([255, 255, 255, 128]) })
      const moving = Object.assign(p.sprite(dot), { x: 15, y: 15, width: 4, height: 4 })
      const items = [p.sprite(src), moving]
      const dirty = createEffectRegion2D({ x: 14, y: 13, width: 12, height: 7 })
      const cases = []
      for (const scale of [1, 0.5, 0.25]) {
        const glow = { type: 'glow', radius: 5, color: [1, 0, 1, 1] }
        const chain = [{ type: 'outline', radius: 1, color: [0, 0, 1, 1] }, glow]
        moving.x = 15
        p.render(items, base)
        const passes = p.apply(base, chain, dst, { scale })
        const fullPixels = p.filterPixels
        const before = read(dst)
        moving.x = 21
        p.render(items, base, dirty)
        p.apply(base, chain, dst, { scale, dirty })
        const changed = p.filterPixels
        const partial = read(dst)
        p.render(items, base)
        p.apply(base, chain, ref, { scale })
        const fresh = read(ref)
        p.apply(base, chain, dst, { scale, area })
        const roi = read(dst)
        const unfiltered = read(base)
        const exact = roi.every((value, i) => {
          const x = Math.floor(i / 4) % w
          const y = h - 1 - Math.floor(i / (4 * w))
          const want = x >= 12 && x < 34 && y >= 10 && y < 31 ? fresh[i] : unfiltered[i]
          return Math.abs(value - want) <= 1
        })
        p.apply(base, [{ type: 'blur', radius: 4 }], ref, { scale })
        const blur = read(ref)
        cases.push({ scale, passes, fullPixels, changed, exact, parity: same(partial, fresh), moved: !same(before, fresh), core: sample(fresh, 12, 17), bloom: sample(fresh, 8, 16)[3], soft: sample(blur, 8, 16)[3] })
      }
      // 修改的矩形没有覆盖右下的青色块。每次切档和选区移动都要消除那里的旧光晕。
      const clip = createEffectRegion2D({ x: 47, y: 43, width: 29, height: 26 })
      const filter = [{ type: 'glow', radius: 7, color: [1, 0, 0, 1] }]
      const options = { scale: 1, area: clip, dirty }
      p.apply(src, filter, dst, options)
      const transitions = []
      function transition(image) {
        const before = read(dst)
        p.apply(image, filter, dst, options)
        const after = read(dst)
        p.apply(image, filter, ref, { scale: options.scale, area: clip })
        const expected = read(ref)
        transitions.push(!same(before, expected) && same(after, expected))
      }
      for (const scale of [0.5, 0.25, 1]) {
        options.scale = scale
        transition(src)
      }
      clip.rect.x = 2
      clip.rect.y = 3
      transition(src)
      transition(base)
      p.render([], dst)
      transition(base)
      const subCalls = []
      const sub = gl.texSubImage2D.bind(gl)
      gl.texSubImage2D = (...args) => {
        subCalls.push([...args.slice(2, 6), args[8].byteLength])
        sub(...args)
      }
      // 偏移后的变化落在输入脏区之外，前一遍也必须覆盖偏移前的采样范围。
      const shift = 'vec4 shadeColor(vec4 src){ return tap(vUV - vec2(7.0 * uTexel.x, 0.0)); }'
      const translated = [green, createShaderFilter2D({ fragment: shift, padding: 7 })]
      const unrestricted = [green, createShaderFilter2D({ fragment: shift })]
      p.apply(src, translated, dst)
      p.apply(src, unrestricted, ref)
      square(13, 14, 2, [0, 255, 0, 128])
      const update = createEffectRegion2D({ x: 13.1, y: 14, width: 1.8, height: 2 })
      p.updateTexture(src, update)
      const patched = read(src)
      p.apply(src, translated, dst, { dirty: update })
      const localPixels = p.filterPixels
      p.apply(src, unrestricted, ref, { dirty: update })
      const widePixels = p.filterPixels
      const shifted = read(dst)
      const wide = read(ref)
      p.apply(src, translated, ref)
      const baseline = read(ref)
      const shader = { localPixels, widePixels, matches: same(shifted, baseline) && same(wide, baseline), changed: sample(shifted, 20, 14) }
      const reset = !gl.isEnabled(gl.SCISSOR_TEST)
      p.apply(src, [green], dst)
      const clipped = p.apply(src, [green], dst, { dirty: createEffectRegion2D({ x: -10, y: -30, width: 5, height: 8 }) })
      const first = p.createRenderTexture(w, h)
      p.apply(src, [green], first, { dirty })
      const outside = sample(read(first), 57, 51)
      // FBO 先可用，第一次分配另一尺寸时才不完整：没有变化的远端也必须保留。
      let lateFallback = true
      if (!readback) {
        const dst2 = p.createRenderTexture(w, h)
        const glow = [{ type: 'glow', radius: 4, color: [0, 0, 1, 1] }]
        p.apply(src, glow, dst2, { scale: 0.5 })
        const reference = read(dst2)
        // 用其他尺寸的滤镜替换池中低分辨率附件，不更换增量更新的源和参数。
        const other = p.createRenderTexture(20, 20)
        for (let k = 0; k < 6; k++) {
          p.resizeRenderTexture(other, 20 + k, 20)
          p.apply(src, [], other)
          p.apply(other, glow)
        }
        square(15, 14, 3, cyan)
        p.updateTexture(src, dirty)
        gl.checkFramebufferStatus = () => gl.FRAMEBUFFER_UNSUPPORTED
        p.apply(src, glow, dst2, { scale: 0.5, dirty })
        const recovered = read(dst2)
        p.apply(src, glow, ref, { scale: 0.5 })
        lateFallback = p.offscreenBackend === 'readback' && same(recovered, read(ref)) && !same(recovered, reference)
      }
      const error = gl.getError()
      p.dispose()
      return { cases, transitions, shader, clipped, outside, lateFallback, reset, error, subCalls, local: [sample(local, 11, 14), sample(local, 12, 14), sample(local, 56, 54)], screen: same(local, screen), patched: [sample(patched, 13, 15), sample(patched, 12, 15)] }
    }, fallback)
    assert.deepEqual(r.local, [[255, 0, 0, 255], [0, 255, 0, 255], [0, 255, 255, 255]])
    assert.deepEqual(r.transitions, [true, true, true, true, true, true])
    assert.ok(r.screen && r.reset && r.lateFallback)
    assert.equal(r.error, 0)
    assert.equal(r.clipped, fallback ? 1 : 0)
    assert.deepEqual(r.outside, [0, 0, 255, 255])
    assert.deepEqual(r.patched, [[0, 128, 0, 128], [255, 0, 0, 255]])
    assert.ok(r.shader.matches)
    assert.deepEqual(r.shader.changed, [0, 0, 0, 128])
    assert.equal(r.shader.widePixels, 2 * 91 * 73)
    assert.equal(r.shader.localPixels < r.shader.widePixels, !fallback)
    const patch = [13, 14, 2, 2, 16]
    assert.deepEqual(r.subCalls, fallback ? [patch] : [patch, [14, 13, 12, 7, 336]])
    for (const item of r.cases) {
      assert.ok(item.exact && item.parity && item.moved, JSON.stringify(item))
      assert.deepEqual(item.core, [255, 0, 0, 255])
      assert.ok(item.bloom > 0 && item.soft > 0 && item.soft < 255)
      if (!fallback) {
        assert.ok(item.changed < item.fullPixels)
      }
    }
    assert.equal(r.cases[0].fullPixels, 3 * 91 * 73)
    assert.equal(r.cases[1].fullPixels, 2 * 91 * 73 + 2 * 46 * 37)
    assert.equal(r.cases[2].fullPixels, 2 * 91 * 73 + 3 * 23 * 19)
  }
}

export async function verifyEffects(page) {
  await verifyRegions(page)
  for (const fallback of ['', 'missing', 'incomplete']) {
    const result = await page.evaluate(async (fallback) => {
      const { createSpritePipeline2D, createShaderFilter2D } = await import('/effects.mjs')
      const canvas = document.createElement('canvas')
      const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: false })
      if (fallback === 'missing') {
        gl.framebufferTexture2D = undefined
      }
      else if (fallback === 'incomplete') {
        gl.checkFramebufferStatus = () => gl.FRAMEBUFFER_UNSUPPORTED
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
      const handles = new Set()
      let created = 0
      for (const name of ['Program', 'Buffer', 'Texture', 'Framebuffer']) {
        const create = gl[`create${name}`].bind(gl)
        const destroy = gl[`delete${name}`].bind(gl)
        gl[`create${name}`] = () => {
          const handle = create()
          created++
          handles.add(handle)
          return handle
        }
        gl[`delete${name}`] = (handle) => {
          handles.delete(handle)
          destroy(handle)
        }
      }
      let draws = 0
      const draw = gl.drawElements.bind(gl)
      gl.drawElements = (...args) => {
        draws++
        draw(...args)
      }
      let restored = 0
      const p = createSpritePipeline2D(canvas, { scaleMode: 'nearest', maxTextures: 2, capacity: 3, allowReadback: true, onRestored: () => restored++ })
      p.resize(9, 7)
      const pixel = new Uint8Array(4)
      function read(x, y) {
        gl.readPixels(x, 6 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
        return [...pixel]
      }
      function sprite(color, x = 0, y = 0) {
        const texture = p.createTexture({ width: 1, height: 1, pixels: new Uint8Array(color) })
        return Object.assign(p.sprite(texture), { x, y })
      }
      const red = sprite([255, 0, 0, 255])
      const blue = sprite([0, 0, 255, 128])
      const green = sprite([0, 255, 0, 255], 1, 1)
      const top = { ...red, alpha: 0.5 }
      const count = p.render([red, blue, top, green, blue, red, blue])
      const first = { count, draws, mixed: read(0, 0), green: read(1, 1) }
      draws = 0
      p.render([red, blue, green, { ...red, visible: false }])
      const ordered = { draws, mixed: read(0, 0) }
      const layer = p.createRenderTexture(9, 7)
      const empty = rejects(() => p.apply(layer, []))
      p.render([blue, green], layer)
      const saved = read(0, 0)
      const feedback = rejects(() => p.render([p.sprite(layer)], layer)) && rejects(() => p.apply(blue.texture, [{ type: 'mask', texture: layer }], layer))
      p.render([p.sprite(layer)])
      const fromLayer = [read(0, 0), read(1, 1), read(0, 6)]
      const half = sprite([0, 0, 0, 128])
      p.apply(layer, [{ type: 'mask', texture: half.texture }])
      const mask = read(0, 0)
      p.apply(layer, [{ type: 'mask', texture: red.texture, invert: true }])
      const inverted = read(1, 1)
      const matrix = [0, 0, 1, 0, 0, 0, 0, 0, 0, 0.25, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0]
      p.apply(layer, [{ type: 'colorMatrix', matrix }])
      const shifted = read(0, 0)
      const fragment = `
        uniform float uGain;
        uniform vec2 uOffset;
        uniform vec3 uPalette[2];
        vec4 shadeColor(vec4 src){
          vec4 s = tap(vUV - vec2(uOffset.x * uTexel.x, uOffset.y / uInputSize.y));
          return vec4(s.b * uPalette[0] + s.g * uPalette[1], s.a) * uGain;
        }`
      const uniforms = { uGain: 1, uOffset: new Float32Array([1, 1]), uPalette: new Float32Array([1, 0, 0, 0, 0, 1]) }
      const shader = createShaderFilter2D({ fragment, uniforms, padding: 1 })
      const custom = [{ type: 'mask', texture: half.texture }, shader]
      p.apply(layer, custom)
      const colored = [read(0, 0), read(1, 1), read(2, 2)]
      const compiled = created
      uniforms.uGain = 0.5
      uniforms.uOffset[0] = 0
      uniforms.uPalette.set([0, 1, 0])
      p.apply(layer, custom)
      const animated = read(0, 1)
      const reused = created === compiled
      const rejected = rejects(() => p.apply(layer, [createShaderFilter2D({ fragment, uniforms: { ...uniforms, uOffset: 1 } })]))
        && rejects(() => p.apply(layer, [createShaderFilter2D({ fragment: 'vec4 shadeColor(vec4 src){ return missing; }' })]))
        && rejects(() => createShaderFilter2D({ fragment, padding: -1 }))
      const dot = { ...red, x: 4, y: 3 }
      p.render([dot], layer)
      const glow = { type: 'glow', radius: 4, color: [0, 1, 0, 1] }
      const outline = { type: 'outline', radius: 1, color: [0, 0, 1, 1] }
      p.apply(layer, [outline])
      const edge = [read(3, 3), read(4, 3), read(2, 3)]
      p.apply(layer, [{ type: 'blur', radius: 4 }])
      const blurred = [read(4, 3), read(4, 2), read(3, 3)]
      p.apply(layer, [glow])
      const halo = [read(4, 3), read(4, 2)]
      const chain = [outline, glow, glow, { type: 'mask', texture: half.texture }]
      const passes = p.apply(layer, chain)
      const center = read(4, 3)
      const small = p.createRenderTexture(5, 3)
      p.render([red], small)
      p.apply(small, chain)
      const initial = created
      p.apply(layer, chain)
      p.apply(small, chain)
      const steady = created === initial
      p.release(small)
      gl.activeTexture(gl.TEXTURE1)
      const unbound = gl.getParameter(gl.TEXTURE_BINDING_2D) === null
      gl.activeTexture(gl.TEXTURE0)
      const reset = gl.getParameter(gl.FRAMEBUFFER_BINDING) === null && gl.getParameter(gl.VIEWPORT).join() === '0,0,9,7'
      const other = createSpritePipeline2D(document.createElement('canvas'))
      const foreign = rejects(() => other.apply(layer, []))
      other.dispose()
      p.resizeRenderTexture(layer, 5, 3)
      const invalidated = rejects(() => p.apply(layer, []))
      const sheet = document.createElement('canvas')
      sheet.width = 2
      sheet.height = 1
      const ink = sheet.getContext('2d')
      ink.fillStyle = '#ffff00'
      ink.fillRect(1, 0, 1, 1)
      const tile = p.sprite(p.createTexture(sheet), { x: 1, y: 0, width: 1, height: 1 })
      p.render([tile], layer)
      p.apply(layer, [])
      const resized = read(0, 0)
      ink.fillStyle = '#00ffff'
      ink.fillRect(1, 0, 1, 1)
      p.updateTexture(tile.texture)
      p.render([tile], layer)
      p.apply(layer, [])
      const updated = read(0, 0)
      const release = p.release(layer) && !p.release(layer) && rejects(() => p.apply(layer, []))
      const backend = p.offscreenBackend
      p.dispose()
      p.dispose()
      const remaining = handles.size
      const error = gl.getError()
      const next = createSpritePipeline2D(canvas)
      let recovery
      if (fallback) {
        recovery = rejects(() => next.createRenderTexture(1, 1))
      }
      else {
        const source = next.createTexture(sheet)
        const target = next.createRenderTexture(2, 1)
        const recoverFilter = createShaderFilter2D({ fragment: 'vec4 shadeColor(vec4 src){ return src.bgra; }' })
        next.apply(source, [recoverFilter], target)
        const loss = gl.getExtension('WEBGL_lose_context')
        function event(name) {
          return new Promise(resolve => canvas.addEventListener(name, resolve, { once: true }))
        }
        const lost = event('webglcontextlost')
        loss.loseContext()
        await lost
        const ready = event('webglcontextrestored')
        await new Promise(resolve => setTimeout(resolve, 0))
        loss.restoreContext()
        await ready
        const stale = rejects(() => next.apply(target, []))
        next.apply(source, [recoverFilter], target)
        next.apply(target, [])
        const recovered = read(8, 0)
        recovery = stale && recovered[0] === 255 && recovered[1] === 255 && restored === 0
      }
      next.dispose()
      return { backend, first, ordered, saved, empty, feedback, fromLayer, mask, inverted, shifted, colored, animated, reused, rejected, edge, blurred, halo, passes, center, steady, unbound, reset, foreign, invalidated, resized, updated, release, remaining, error, recovery }
    }, fallback)
    assert.equal(result.backend, fallback ? 'readback' : 'framebuffer')
    assert.deepEqual(result.first, { count: 3, draws: 3, mixed: [127, 0, 128, 255], green: [0, 255, 0, 255] })
    assert.deepEqual(result.ordered, { draws: 2, mixed: [127, 0, 128, 255] })
    assert.deepEqual(result.saved, result.ordered.mixed)
    assert.deepEqual(result.fromLayer, [[0, 0, 128, 128], [0, 255, 0, 255], [0, 0, 0, 0]])
    assert.deepEqual(result.mask, [0, 0, 64, 64])
    assert.deepEqual(result.inverted, [0, 0, 0, 0])
    assert.deepEqual(result.shifted, [128, 32, 0, 128])
    assert.deepEqual(result.colored, [[0, 0, 0, 0], [64, 0, 0, 64], [0, 0, 128, 128]])
    assert.deepEqual(result.animated, [0, 32, 0, 32])
    assert.ok(result.reused && result.rejected)
    assert.deepEqual(result.edge, [[0, 0, 255, 255], [255, 0, 0, 255], [0, 0, 0, 0]])
    assert.ok(result.blurred[0][3] > result.blurred[1][3] && result.blurred[1][3] > 0)
    assert.deepEqual(result.blurred[1], result.blurred[2])
    assert.deepEqual(result.halo[0], [255, 0, 0, 255])
    assert.ok(result.halo[1][1] > 0 && result.halo[1][1] === result.halo[1][3])
    assert.equal(result.passes, 6)
    assert.deepEqual(result.center, [128, 0, 0, 128])
    assert.deepEqual(result.resized, [255, 255, 0, 255])
    assert.deepEqual(result.updated, [0, 255, 255, 255])
    assert.equal(result.remaining, 0)
    assert.equal(result.error, 0)
    for (const name of ['empty', 'feedback', 'steady', 'unbound', 'reset', 'foreign', 'invalidated', 'release', 'recovery']) {
      assert.equal(result[name], true, `${result.backend}: ${name}`)
    }
  }
}
