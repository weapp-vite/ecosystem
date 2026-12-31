import assert from 'node:assert/strict'

export async function verifyShadows(page) {
  const r = await page.evaluate(async () => {
    const { createPbrMesh } = await import('/studio.mjs')
    const { createShadowPbrRenderer } = await import('/gltf.mjs')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const gl = canvas.getContext('webgl', { depth: true, antialias: false })
    const targets = []
    const allocate = gl.createFramebuffer.bind(gl)
    gl.createFramebuffer = () => {
      const target = allocate()
      targets.push(target)
      return target
    }
    const live = () => targets.filter(t => gl.isFramebuffer(t)).length
    const renderer = createShadowPbrRenderer(gl, 256)
    const repeat = (...v) => new Float32Array([...v, ...v, ...v, ...v])
    function quad(axis) {
      const positions = new Float32Array(12)
      const normals = new Float32Array(12)
      for (let i = 0; i < 4; i++) {
        positions[i * 3 + (axis + 1) % 3] = i === 1 || i === 2 ? 1 : -1
        positions[i * 3 + (axis + 2) % 3] = i < 2 ? -1 : 1
        normals[i * 3 + axis] = 1
      }
      return { positions, normals, uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), indices: new Uint16Array([0, 1, 2, 2, 3, 0]) }
    }
    const bytes = new Uint8Array(4)
    function draw(scene) {
      renderer.render(scene)
      gl.readPixels(64, 64, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
      return [...bytes]
    }
    const wall = createPbrMesh(quad(2), { clearcoat: 0.3, clearcoatRoughness: 0.5 })
    wall.castShadow = false
    const actor = createPbrMesh(wall.geometry, { alphaMode: 'MASK' })
    actor.scale = [0.4, 0.4, 0.4]
    actor.position = [-1, 0, 1]
    actor.skin = {
      joints: repeat(0, 0, 0, 0),
      weights: repeat(1, 0, 0, 0),
      matrices: new Float32Array([0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    }
    actor.morph = { targets: [{ positions: repeat(2, 0, 0) }], weights: [0] }
    const camera = { position: [0, 0, 5], target: [0, 0, 0] }
    const scene = {
      meshes: [wall, actor],
      camera,
      directional: { direction: [1, 0, -1], color: [4, 0, 0] },
      cascades: { splits: [4, 8, 12], blend: 0.25 },
      point: { position: [-2, 0, 2], color: [0, 32, 0], shadow: { near: 0.2, far: 15 } },
    }
    const sample = (z) => {
      camera.position[2] = z
      return draw(scene)
    }
    const covered = [2.5, 3.9, 4, 4.1, 7.9, 8, 8.1, 10].map(sample)
    const distant = sample(13)
    actor.morph.weights[0] = 1
    const moved = sample(5)
    actor.morph.weights[0] = 0
    actor.material.opacity = 0
    const masked = draw(scene)
    actor.material.opacity = 1
    wall.receiveShadow = false
    const bypass = draw(scene)
    wall.receiveShadow = true
    const reused = targets.length
    // 遮挡物在第一段光轴范围外、第二段范围内，跨界必须连续变暗而非硬切。
    scene.cascades = { splits: [4, 12], blend: 0.25, padding: 0, filter: 'hard' }
    actor.position = [-4.5, 0, 4.5]
    const transition = [2.9, 3.52, 4, 4.1].map(z => sample(z)[0])
    const faces = []
    const point = { position: [0.5, 1, -0.75], color: [0, 0, 80], shadow: { near: 0.2, far: 10 } }
    // 每次从偏轴相机看向接收片，使遮挡片只挡光、不挡相机。分别覆盖正负六面与非中心坐标。
    for (let axis = 0; axis < 3; axis++) {
      const plane = quad(axis)
      for (const sign of [-1, 1]) {
        const receiver = createPbrMesh(plane)
        receiver.castShadow = false
        const blocker = createPbrMesh(plane)
        blocker.scale = [0.3, 0.3, 0.3]
        const delta = [0, 0, 0]
        delta[axis] = sign * 4
        delta[(axis + 1) % 3] = 1.2
        delta[(axis + 2) % 3] = -0.6
        receiver.position = point.position.map((p, i) => p + delta[i])
        blocker.position = point.position.map((p, i) => p + 0.5 * delta[i])
        const eye = [...receiver.position]
        eye[axis] -= sign * 5
        eye[(axis + 1) % 3] += 1.8
        const face = { meshes: [receiver, blocker], point, camera: { position: eye, target: receiver.position } }
        const dark = draw(face)[2]
        blocker.castShadow = false
        faces.push([dark, draw(face)[2]])
      }
    }
    const one = live()
    draw({ camera, meshes: [wall] })
    const none = live()
    sample(5)
    renderer.dispose()
    return { covered, moved, masked, bypass, distant, transition, faces, reused, one, none, released: live(), error: gl.getError() }
  })
  const detail = JSON.stringify(r)
  assert.equal(r.error, 0, detail)
  assert.deepEqual([r.reused, r.one, r.none, r.released], [1, 1, 0, 0], detail)
  for (const pixel of r.covered) {
    assert.ok(pixel[0] < 10 && pixel[1] < 10, detail)
  }
  for (const pixel of [r.moved, r.masked, r.bypass]) {
    assert.ok(pixel[0] > 120 && pixel[1] > 120, detail)
  }
  assert.ok(r.distant[0] > 120 && r.distant[1] < 10, detail)
  const [lit, middle, edge, past] = r.transition
  assert.ok(lit > 120 && middle > 50 && middle < lit - 15 && edge < 10 && past < 10, detail)
  for (const [dark, bright] of r.faces) {
    assert.ok(dark < 10 && bright > 120, detail)
  }
}
