import assert from 'node:assert/strict'

/** 用两个真实上下文验证嵌套捕获、像素行距、材质借用与目标释放的边界。 */
export async function verifyTargets(page) {
  const results = await page.evaluate(async () => {
    const { createPbrRenderer, createPbrMesh } = await import('/studio.mjs')
    const { createRenderTarget3D } = await import('/spatial.mjs')
    const samples = []
    for (const backend of ['webgl', 'webgl2']) {
      const gl = document.createElement('canvas').getContext(backend)
      const other = document.createElement('canvas').getContext(backend)
      const guards = []
      function refused(fn) {
        try {
          fn()
        }
        catch (error) {
          guards.push(error.message)
        }
      }
      const texture = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, texture)
      const first = createRenderTarget3D(gl, 3, 2, { depth: false })
      const second = createRenderTarget3D(gl, 48, 48)
      const retained = gl.getParameter(gl.TEXTURE_BINDING_2D) === texture
      refused(() => first.texture)
      const read = backend === 'webgl2' ? gl.createFramebuffer() : null
      if (read) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read)
        gl.pixelStorei(gl.PACK_ROW_LENGTH, 17)
        gl.pixelStorei(gl.PACK_SKIP_ROWS, 2)
        gl.pixelStorei(gl.PACK_SKIP_PIXELS, 3)
      }
      gl.pixelStorei(gl.PACK_ALIGNMENT, 8)
      gl.viewport(3, 4, 5, 6)
      const external = () => gl.getParameter(gl.FRAMEBUFFER_BINDING) === null
        && String(gl.getParameter(gl.VIEWPORT)) === '3,4,5,6'
        && gl.getParameter(gl.PACK_ALIGNMENT) === 8
        && (!read || (gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) === read
          && gl.getParameter(gl.PACK_ROW_LENGTH) === 17 && gl.getParameter(gl.PACK_SKIP_ROWS) === 2 && gl.getParameter(gl.PACK_SKIP_PIXELS) === 3))
      const solid = (red, green) => {
        gl.clearColor(red, green, 0, 1)
        gl.clear(gl.COLOR_BUFFER_BIT)
      }
      let restored = false
      first.render(() => {
        const original = gl.getParameter(gl.FRAMEBUFFER_BINDING)
        refused(() => first.resize(5, 3))
        refused(() => first.dispose())
        second.render(() => solid(0, 1))
        restored = gl.getParameter(gl.FRAMEBUFFER_BINDING) === original && String(gl.getParameter(gl.VIEWPORT)) === '0,0,3,2'
        solid(1, 0)
      })
      const rgba = new Uint8Array(26).fill(65)
      first.readPixels(0, 0, 3, 2, rgba.subarray(1, 25))
      const packed = rgba[0] === 65 && rgba[25] === 65 && rgba.slice(1, 25).every((v, i) => v === [255, 0, 0, 255][i % 4])
      const saved = external()
      const renderer = createPbrRenderer(gl)
      const geometry = {
        positions: new Float32Array([-2, -2, 0, 2, -2, 0, 0, 2, 0]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
        uvs: new Float32Array([0, 0, 1, 0, 0.5, 1]),
      }
      const mesh = createPbrMesh(geometry, { baseColorMap: first })
      const draw = () => renderer.render({ meshes: [mesh], camera: { position: [0, 0, 3] }, directional: { direction: [0, 0, -1], color: [4, 4, 4] } })
      second.render(draw)
      const red = [...second.readPixels(24, 24, 1, 1)]
      const old = first.texture
      refused(() => first.resize(0, 1))
      const intact = first.texture === old && first.readPixels(0, 0, 1, 1)[0] === 255
      first.resize(7, 5)
      const retired = !gl.isTexture(old)
      refused(() => first.texture)
      first.render(() => solid(0, 1))
      const next = first.texture
      first.resize(7, 5)
      refused(() => first.readPixels(6, 3, 2, 1))
      refused(() => first.readPixels(0, 0, 1, 1, new Uint8Array(3)))
      refused(() => first.sampleTexture(other))
      second.render(draw)
      const green = [...second.readPixels(24, 24, 1, 1)]
      renderer.release(first)
      const borrowed = first.texture === next && gl.isTexture(next)
      refused(() => first.render(draw))
      const recovered = external()
      refused(() => first.texture)
      refused(() => first.render(() => Promise.resolve()))
      renderer.dispose()
      first.dispose()
      first.dispose()
      refused(() => first.render(draw))
      const released = !gl.isTexture(next)
      second.dispose()
      if (read) {
        gl.deleteFramebuffer(read)
      }
      gl.deleteTexture(texture)
      samples.push({ backend, retained, restored, packed, saved, red, green, intact, retired, borrowed, recovered, released, guards, error: gl.getError() })
    }
    return samples
  })
  for (const result of results) {
    for (const key of ['retained', 'restored', 'packed', 'saved', 'intact', 'retired', 'borrowed', 'recovered', 'released']) {
      assert.equal(result[key], true, `${key}: ${JSON.stringify(result)}`)
    }
    const { red, green, guards, error } = result
    assert.ok(red[0] > red[1] + 75 && green[1] > green[0] + 75, JSON.stringify(result))
    assert.equal(guards.length, 12)
    assert.match(guards[8], /active/)
    assert.match(guards[10], /synchronous/)
    assert.equal(error, 0)
  }
  return results.map(({ backend, red, green }) => ({ backend, red, green }))
}
