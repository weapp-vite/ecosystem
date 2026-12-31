import assert from 'node:assert/strict'

export async function verifyStudio(page) {
  const r = await page.evaluate(async () => {
    const { createPbrMesh, createPbrRenderer } = await import('/studio.mjs')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const gl = canvas.getContext('webgl', { depth: true, antialias: false })
    const renderer = createPbrRenderer(gl, 128)
    const quad = {
      positions: new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint16Array([0, 1, 2, 2, 3, 0]),
    }
    const wall = createPbrMesh(quad)
    wall.scale = [2, 2, 1]
    wall.castShadow = false
    const caster = createPbrMesh(quad)
    caster.position = [-1, 0, 1]
    caster.scale = [0.35, 0.35, 1]
    const sun = { direction: [1, 0, -1], color: [3, 3, 3] }
    const scene = {
      camera: { position: [0, 0, 4], target: [0, 0, 0] },
      meshes: [wall, caster],
      directional: sun,
      shadow: { light: 'directional', center: [0, 0, 0], radius: 3 },
    }
    function pixel() {
      renderer.render(scene)
      const bytes = new Uint8Array(4)
      gl.readPixels(64, 64, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
      return [...bytes]
    }
    const shadow = pixel()
    const sunShadow = scene.shadow
    scene.shadow = undefined
    const unshadowed = pixel()
    scene.shadow = sunShadow
    caster.material = { alphaMode: 'MASK', opacity: 0.5, alphaCutoff: 0.5 }
    const cutoff = pixel()
    caster.material.baseColorMap = { width: 1, height: 1, pixels: new Uint8Array([255, 255, 255, 127]) }
    const hole = pixel()
    caster.material.alphaMode = 'BLEND'
    const glass = pixel()
    caster.material = {}
    caster.position[1] = 1.3
    const lit = pixel()
    const tex = { width: 1, height: 1, pixels: new Uint8Array([255, 8, 0, 255]) }
    wall.material.baseColorMap = tex
    const red = pixel()
    tex.pixels.set([5, 255, 0, 255])
    renderer.release(tex)
    const green = pixel()
    scene.shadow = scene.directional = undefined
    const night = pixel()
    scene.environment = { sky: [1, 1, 1], horizon: [1, 1, 1], ground: [1, 1, 1] }
    const environment = pixel()
    renderer.dispose()
    const { createAdvancedPbrRenderer } = await import('/gltf.mjs')
    const skinned = createAdvancedPbrRenderer(gl, 64)
    const ghost = (z, emissive) => {
      const mesh = createPbrMesh(quad, { emissive, alphaMode: 'BLEND', opacity: 0.5 })
      const weights = new Float32Array(16)
      for (let i = 0; i < 16; i += 4) {
        weights[i] = 1
      }
      mesh.skin = {
        joints: new Float32Array(16),
        weights,
        matrices: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, z, 1]),
      }
      return mesh
    }
    const a = ghost(1, [1, 0, 0])
    const b = ghost(-1, [0, 0, 1])
    function composite() {
      skinned.render({ meshes: [a, b], camera: scene.camera })
      const color = new Uint8Array(4)
      gl.readPixels(64, 64, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, color)
      return Array.from(color)
    }
    const nearRed = composite()
    a.skin.matrices[14] = -2
    const nearBlue = composite()
    skinned.dispose()
    return { nearRed, nearBlue, shadow, lit, red, green, night, environment, unshadowed, cutoff, hole, glass, error: gl.getError() }
  })
  assert.equal(r.error, 0)
  assert.ok(r.nearRed[0] > r.nearRed[2] + 30 && r.nearBlue[2] > r.nearBlue[0] + 30, JSON.stringify(r))
  assert.ok(r.lit[0] > r.shadow[0] + 70, JSON.stringify(r))
  assert.deepEqual(r.unshadowed, r.lit)
  assert.deepEqual(r.cutoff, r.shadow)
  assert.deepEqual(r.hole, r.lit)
  assert.deepEqual(r.glass, r.lit)
  assert.ok(r.red[0] > r.red[1] + 70 && r.green[1] > r.green[0] + 70, JSON.stringify(r))
  assert.ok(r.environment[1] > r.night[1] + 70, JSON.stringify(r))
}
