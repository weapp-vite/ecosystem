import assert from 'node:assert/strict'

export async function verifyAdvanced(page) {
  const r = await page.evaluate(async () => {
    const { createPbrMesh, createPbrRenderer } = await import('/studio.mjs')
    const { createAdvancedPbrRenderer } = await import('/gltf.mjs')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const gl = canvas.getContext('webgl', { depth: true, antialias: false })
    const camera = { position: [0, 0, 5], target: [0, 0, 0] }
    const repeat = (...values) => new Float32Array([...values, ...values, ...values, ...values])
    const quad = {
      positions: new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
      normals: repeat(0, 0, 1),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint16Array([0, 1, 2, 2, 3, 0]),
    }
    const wall = createPbrMesh(quad)
    wall.scale = [3, 3, 1]
    wall.castShadow = false
    const actor = createPbrMesh(quad, { emissive: [0, 0, 2] })
    actor.receiveShadow = false
    actor.position = [-1, 0, 1]
    actor.scale = [0.25, 0.25, 0.25]
    // 局部 +X 在骨骼旋转后沿世界 +Y 移动 0.8；若先蒙皮再形变，两处投影都将落在错误的位置。
    actor.skin = {
      joints: repeat(0, 0, 0, 0),
      weights: repeat(1, 0, 0, 0),
      matrices: new Float32Array([0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    }
    actor.morph = {
      targets: [{ positions: repeat(3.2, 0, 0) }, { normals: repeat(0, -1, -1) }],
      weights: [0, 0],
    }
    const shadow = { light: 'directional', center: [0, 0, 0], radius: 3, filter: 'hard' }
    const second = { color: [0, 6, 0], direction: [2, 0, -1], shadow }
    const scene = {
      camera,
      meshes: [wall, actor],
      directional: { color: [4, 0, 0], direction: [1, 0, -1] },
      shadow,
      extraLights: [second],
    }
    const bytes = new Uint8Array(4)
    function pixel(x = 64, y = 64) {
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
      return [...bytes]
    }
    function distance(y) {
      const [r, g, b] = pixel(36, y)
      return (r + (g + b / 255) / 255) / 255 * 1000
    }
    const targets = []
    const allocate = gl.createFramebuffer.bind(gl)
    gl.createFramebuffer = () => {
      const target = allocate()
      targets.push(target)
      return target
    }
    const live = () => targets.filter(t => gl.isFramebuffer(t)).length
    const renderer = createAdvancedPbrRenderer(gl, 256)
    function pose(weight) {
      actor.morph.weights[0] = weight
      renderer.render(scene)
      const color = [pixel(36, 64)[2], pixel(36, 86)[2]]
      const shadows = [pixel(64, 64), pixel(86, 64), pixel(64, 82), pixel(86, 82)]
      renderer.renderDepth(scene)
      return { color, shadows, depth: [distance(64), distance(86)] }
    }
    const start = pose(0)
    const moved = pose(1)
    const both = live()
    renderer.render({ ...scene, extraLights: [] })
    const single = live()
    const side = { meshes: [actor], camera, directional: { color: [4, 0, 0], direction: [-1, 0, 0] } }
    renderer.render(side)
    const flat = pixel(36, 86)[0]
    actor.morph.weights[1] = 1
    renderer.render(side)
    const turned = pixel(36, 86)[0]
    const none = live()

    const red = createPbrMesh(quad, { alphaMode: 'BLEND', opacity: 0.5, emissive: [1, 0, 0] })
    const blue = createPbrMesh(quad, { alphaMode: 'BLEND', opacity: 0.5, emissive: [0, 0, 1] })
    red.skin = actor.skin
    red.position[2] = -1
    red.morph = { targets: [{ positions: repeat(0, 0, 2) }], weights: [0] }
    const layers = { meshes: [red, blue], camera }
    renderer.render(layers)
    const back = pixel()
    red.morph.weights[0] = 1
    renderer.render(layers)
    const front = pixel()

    const coat = createPbrMesh(quad, { metallic: 1, baseColor: [0, 0, 0], clearcoat: 1, clearcoatRoughness: 1 })
    const direct = { camera, meshes: [coat], directional: { color: [2, 2, 2], direction: [0, 0, -1] } }
    const texture = (...rgb) => ({ width: 1, height: 1, pixels: new Uint8Array([...rgb, 255]) })
    function highlight(r, g, normal, scale) {
      const packed = texture(r, g, 255)
      coat.material.clearcoatMap = coat.material.clearcoatRoughnessMap = packed
      coat.material.clearcoatNormalMap = normal
      coat.material.clearcoatNormalScale = scale
      renderer.render(direct)
      return pixel()[0]
    }
    const tilted = texture(255, 128, 180)
    const gloss = [highlight(255, 0), highlight(0, 0), highlight(255, 255), highlight(255, 0, tilted), highlight(255, 0, tilted, 0)]
    function refuses(draw) {
      try {
        draw()
        return false
      }
      catch (error) {
        return error instanceof RangeError
      }
    }
    const overflow = refuses(() => renderer.render({ ...scene, extraLights: Array.from({ length: renderer.extraLightLimit + 1 }).fill(second) }))
    const badWeight = refuses(() => {
      red.morph.weights[0] = NaN
      renderer.render(layers)
    })
    renderer.dispose()
    const base = createPbrRenderer(gl)
    actor.skin = undefined
    const unsupported = refuses(() => base.render(side))
    base.dispose()
    return { start, moved, both, single, none, flat, turned, back, front, gloss, overflow, badWeight, unsupported, error: gl.getError() }
  })
  const detail = JSON.stringify(r)
  assert.equal(r.error, 0, detail)
  assert.ok(r.overflow && r.badWeight && r.unsupported, detail)
  assert.deepEqual([r.both, r.single, r.none], [2, 1, 0], detail)
  for (const [pose, i] of [[r.start, 0], [r.moved, 1]]) {
    assert.ok(pose.color[i] > 180 && pose.color[1 - i] < 5, detail)
    assert.ok(Math.abs(pose.depth[i] - 4) < 0.01 && Math.abs(pose.depth[1 - i] - 5) < 0.01, detail)
    for (let c = 0; c < 2; c++) {
      const shadow = pose.shadows[2 * i + c]
      assert.ok(shadow[c] < 10 && shadow[1 - c] > 120 && pose.shadows[2 * (1 - i) + c][c] > 120, detail)
    }
  }
  assert.ok(r.turned > r.flat + 100, detail)
  assert.ok(r.back[2] > r.back[0] + 30 && r.front[0] > r.front[2] + 30, detail)
  const [bright, bare, rough, tilted, reset] = r.gloss
  assert.ok(bright > 180 && bare < 5 && rough < 50 && tilted < 50 && reset === bright, detail)
}
