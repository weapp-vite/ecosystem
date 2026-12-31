import assert from 'node:assert/strict'

export async function verifyMaterials(page) {
  const result = await page.evaluate(async () => {
    const { createRenderer3D, createShader3D, createMaterial3D, createLitMaterial3D } = await import('/3d.mjs')
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl')
    const renderer = createRenderer3D(canvas, { contextRecovery: true })
    renderer.resize(41, 41)
    const pixel = new Uint8Array(4)
    function sample(...meshes) {
      renderer.render(meshes)
      gl.readPixels(20, 20, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return [...pixel]
    }
    const shader = createShader3D({
      vertex: 'uniform float shift; vec3 transformPosition(vec3 p) { return p + vec3(shift, 0., 0.); }',
      fragment: 'uniform vec3 tint; vec3 shadeColor(vec3 c) { return c * tint; }',
    })
    const red = createMaterial3D(shader, { tint: new Float32Array([1, 0, 0]), shift: 0 })
    const green = createMaterial3D(shader, { tint: new Float32Array([0, 1, 0]), shift: 0 })
    const a = renderer.createPlane({ material: red })
    const b = renderer.createPlane({ material: green, alpha: 0.5 })
    const tinted = sample(a)
    const handle = gl.getParameter(gl.CURRENT_PROGRAM)
    // 使用真正的 WebGL 程序和像素输出，同时检查热帧没有重复跨越 JS / GPU 边界。
    const calls = []
    for (const method of ['uniform1f', 'uniform3fv', 'uniformMatrix4fv']) {
      const upload = gl[method].bind(gl)
      gl[method] = (...args) => {
        calls.push(method)
        return upload(...args)
      }
    }
    const unchanged = sample(a)
    const stableUploads = calls.splice(0)
    red.uniforms.shift = 3
    const shifted = sample(a)
    const changedUploads = calls.splice(0)
    for (const method of ['uniform1f', 'uniform3fv', 'uniformMatrix4fv']) {
      Reflect.deleteProperty(gl, method)
    }
    const blended = sample(b)
    red.uniforms.shift = new Float32Array([0])
    red.uniforms.tint.set([0, 0, 1])
    const switched = sample(a)
    red.uniforms.tint.set([1, 0, 0])
    const edited = sample(a)
    b.position[0] = 3
    sample(a, b)
    const singleAgain = sample(a)
    const camera = { position: [0, 0, 5], target: [0, 0, 0] }
    const origin = [0, 0, 0]
    const center = renderer.project(origin, camera)
    camera.target[0] = 2
    const moved = renderer.project(origin, camera)
    renderer.render([a], camera)
    gl.readPixels(20, 20, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    const panned = [...pixel]
    const reset = sample(a)
    const cameraChanged = center.x === 20.5 && moved.x < center.x
    a.dispose()
    const shared = gl.isProgram(handle) && handle === gl.getParameter(gl.CURRENT_PROGRAM)
    b.dispose()
    const released = !gl.isProgram(handle)
    const oldMesh = renderer.createPlane({ material: red })
    sample(oldMesh)
    const warm = gl.getParameter(gl.CURRENT_PROGRAM)
    renderer.retainMaterialPrograms()
    renderer.retainMaterialPrograms()
    oldMesh.dispose()
    const nextMesh = renderer.createPlane({ material: green })
    const warmColor = sample(nextMesh)
    const sameProgram = gl.getParameter(gl.CURRENT_PROGRAM) === warm
    nextMesh.dispose()
    const unpinned = !gl.isProgram(warm)
    const lights = createLitMaterial3D({ ambient: [0.25, 0, 0], directional: { direction: [0, 0, -3], color: [0, 1, 0] } })
    const box = renderer.createBox({ color: 0xFFFFFF, material: lights, size: [2, 1, 0.5] })
    const sun = sample(box)
    const litHandle = gl.getParameter(gl.CURRENT_PROGRAM)
    const plane = renderer.createPlane({ material: lights })
    plane.rotation[1] = Math.PI / 3
    const angled = sample(plane)
    plane.rotation[1] = 0
    lights.setLights({ points: [{ position: [0, 0, 1], color: [0, 0, 1], radius: 2 }] })
    const point = sample(plane)
    const reused = gl.getParameter(gl.CURRENT_PROGRAM) === litHandle
    plane.position[2] = -2
    const outside = sample(plane)
    plane.position[2] = 0
    const image = document.createElement('canvas')
    image.width = image.height = 2
    const paint = image.getContext('2d')
    paint.fillStyle = '#ff0000'
    paint.fillRect(0, 0, 2, 2)
    lights.setLights({ ambient: [1, 1, 1] })
    const cutout = renderer.createPlane({ material: lights, texture: image, alphaCutoff: 0.5 })
    const textured = sample(cutout)
    const uv = gl.getAttribLocation(gl.getParameter(gl.CURRENT_PROGRAM), 'aUV')
    const uvReleased = !gl.getVertexAttrib(uv, gl.VERTEX_ATTRIB_ARRAY_ENABLED)
    paint.clearRect(0, 0, 2, 2)
    renderer.updateTexture(image)
    const discarded = sample(cutout)
    cutout.setFrame(undefined, null)
    const untextured = sample(cutout)
    const normals = new Float32Array([1, 0, 1, 1, 0, 1, 1, 0, 1])
    const vertices = new Float32Array([-1, -1, 0, 1, 1, 1, 1, -1, 0, 1, 1, 1, 0, 1, 0, 1, 1, 1])
    const geometry = new Set()
    const send = gl.bufferData.bind(gl)
    gl.bufferData = (target, array, usage) => {
      if (array.length === vertices.length) {
        geometry.add(gl.getParameter(gl.ARRAY_BUFFER_BINDING))
      }
      send(target, array, usage)
    }
    const copy = renderer.createMesh(vertices)
    const triangle = renderer.createMesh(vertices, { material: lights, normals })
    const sharedBuffers = [geometry.size]
    vertices.fill(0)
    const changed = renderer.createMesh(vertices)
    sharedBuffers.push(geometry.size)
    changed.dispose()
    copy.dispose()
    sharedBuffers.push(...Array.from(geometry, handle => gl.isBuffer(handle)))
    triangle.scale[0] = 2
    lights.setLights({ directional: { direction: [0, 0, -1], color: [1, 0, 0] } })
    const scaled = sample(triangle)
    normals.fill(0)
    renderer.retainMaterialPrograms()
    const ext = gl.getExtension('WEBGL_lose_context')
    const lost = new Promise(resolve => canvas.addEventListener('webglcontextlost', () => resolve(), { once: true }))
    ext.loseContext()
    await lost
    const restored = new Promise(resolve => canvas.addEventListener('webglcontextrestored', () => resolve(), { once: true }))
    setTimeout(() => ext.restoreContext(), 0)
    await restored
    const recovered = sample(triangle)
    sharedBuffers.push(geometry.size)
    gl.bufferData = send
    let failed = false
    try {
      renderer.createBox({ material: createMaterial3D(createShader3D({ fragment: 'invalid glsl' })) })
    }
    catch (error) {
      failed = error.message.includes('compile fragment shader')
    }
    const plain = renderer.createPlane({ color: 0x0000FF })
    const fallback = sample(plain)
    const finalMesh = renderer.createPlane({ material: green })
    sample(finalMesh)
    const pinned = gl.getParameter(gl.CURRENT_PROGRAM)
    renderer.retainMaterialPrograms()
    finalMesh.dispose()
    renderer.dispose()
    const error = gl.getError()
    return {
      retained: [warmColor, sameProgram, unpinned, !gl.isProgram(pinned)],
      tinted,
      unchanged,
      stableUploads,
      changedUploads,
      shifted,
      blended,
      switched,
      edited,
      singleAgain,
      panned,
      reset,
      cameraChanged,
      shared,
      released,
      sun,
      angled,
      point,
      reused,
      outside,
      textured,
      uvReleased,
      discarded,
      untextured,
      scaled,
      sharedBuffers,
      recovered,
      failed,
      fallback,
      error,
    }
  })
  assert.deepEqual(result.retained, [[0, 255, 0, 255], true, true, true])
  assert.deepEqual(result.tinted, [255, 0, 0, 255])
  assert.deepEqual(result.unchanged, result.tinted)
  assert.deepEqual(result.stableUploads, [])
  assert.deepEqual(result.changedUploads, ['uniform1f'])
  assert.deepEqual(result.shifted, [0, 0, 0, 0])
  assert.deepEqual(result.blended, [0, 128, 0, 128])
  assert.deepEqual(result.switched, [0, 0, 255, 255])
  assert.deepEqual(result.edited, result.tinted)
  assert.deepEqual(result.singleAgain, result.tinted)
  assert.ok(result.cameraChanged)
  assert.deepEqual(result.panned, [0, 0, 0, 0])
  assert.deepEqual(result.reset, result.tinted)
  assert.ok(result.shared && result.released && result.reused)
  assert.deepEqual(result.sun, [64, 255, 0, 255])
  assert.ok(Math.abs(result.angled[1] - 128) <= 1)
  assert.ok(Math.abs(result.point[2] - 191) <= 1)
  assert.deepEqual(result.outside, [0, 0, 0, 255])
  assert.deepEqual(result.textured, [255, 0, 0, 255])
  assert.ok(result.uvReleased)
  assert.deepEqual(result.discarded, [0, 0, 0, 0])
  assert.deepEqual(result.untextured, [255, 255, 255, 255])
  assert.ok(Math.abs(result.scaled[0] - 228) <= 1)
  assert.deepEqual(result.sharedBuffers, [1, 2, true, false, 3])
  assert.deepEqual(result.recovered, result.scaled)
  assert.ok(result.failed)
  assert.deepEqual(result.fallback, [0, 0, 255, 255])
  assert.equal(result.error, 0)
  console.log('WebGL materials: shared programs, uniforms, lights, texture cutout and context recovery passed')
}

export async function verifyGpuSkin(page) {
  const result = await page.evaluate(async () => {
    const { createRenderer3D, createLitMaterial3D } = await import('/3d.mjs')
    const { boneTexture, loadGltfAnimation, loadGltfCrowd } = await import('/gltf.mjs')
    const canvas = document.createElement('canvas')
    const renderer = createRenderer3D(canvas, { contextRecovery: true })
    renderer.resize(64, 64)
    const gl = canvas.getContext('webgl')
    const bytes = new ArrayBuffer(128)
    const data = new Float32Array(bytes)
    data.set([-0.8, -0.6, 0, 0.8, -0.6, 0, 0, 0.8, 0])
    new Uint8Array(bytes, 36, 12).set([0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0])
    new Uint8Array(bytes, 48, 12).set([100, 100, 0, 0, 100, 100, 0, 0, 100, 100, 0, 0])
    data.set([0, 1, 0, 0, 0, 3, 0, 0], 15)
    const source = {
      asset: { version: '2.0' },
      buffers: [{ byteLength: bytes.byteLength, uri: 'test.bin' }],
      bufferViews: [{ buffer: 0, byteLength: bytes.byteLength }],
      accessors: [
        { bufferView: 0, count: 3, componentType: 5126, type: 'VEC3' },
        { bufferView: 0, count: 3, componentType: 5121, type: 'VEC4', byteOffset: 36 },
        { bufferView: 0, count: 3, componentType: 5121, type: 'VEC4', normalized: true, byteOffset: 48 },
        { bufferView: 0, count: 2, componentType: 5126, type: 'SCALAR', byteOffset: 60 },
        { bufferView: 0, count: 2, componentType: 5126, type: 'VEC3', byteOffset: 68 },
      ],
      scenes: [{ nodes: [0, 1, 2] }],
      nodes: [{ mesh: 0, skin: 0 }, {}, {}],
      skins: [{ joints: [1, 2] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }] }],
      animations: [{ samplers: [{ input: 3, output: 4 }], channels: [{ sampler: 0, target: { node: 2, path: 'translation' } }] }],
    }
    const options = { resolveBuffer: () => bytes, material: () => createLitMaterial3D({ ambient: [1, 1, 1] }) }
    const cpu = await loadGltfAnimation(renderer, source, options)
    const gpu = await loadGltfAnimation(renderer, source, { ...options, skinning: 'gpu' })
    const pixel = new Uint8Array(4)
    function sample(actor, time) {
      actor.play(0)
      actor.seek(time)
      renderer.render(actor.meshes)
      return [32, 49].map((x) => {
        gl.readPixels(x, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
        return pixel[0] > 200
      })
    }
    const frames = [sample(gpu, 0), sample(gpu, 1), sample(cpu, 1)]
    const attributes = Array.from({ length: gl.getParameter(gl.MAX_VERTEX_ATTRIBS) }, (_, i) => gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_ENABLED))
    const param = gl.getParameter.bind(gl)
    gl.getParameter = key => key === gl.MAX_VERTEX_UNIFORM_VECTORS ? 16 : param(key)
    const fallback = await loadGltfAnimation(renderer, source, { ...options, skinning: 'auto' })
    gl.getParameter = param
    frames.push(sample(fallback, 1))
    const ext = gl.getExtension('ANGLE_instanced_arrays')
    const getExtension = gl.getExtension.bind(gl)
    async function crowdSamples(instanced, mode = 'uniform') {
      gl.getParameter = (key) => {
        if (key === gl.MAX_VERTEX_UNIFORM_VECTORS) {
          return 32
        }
        if (mode === 'split' && key === gl.MAX_TEXTURE_SIZE) {
          return 4
        }
        if (mode === 'disabled' && key === gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) {
          return 0
        }
        return param(key)
      }
      if (!instanced) {
        gl.getExtension = name => name === 'ANGLE_instanced_arrays' ? null : getExtension(name)
      }
      const crowd = await loadGltfCrowd(renderer, source, 3, { ...options, boneTexture: mode === 'uniform' ? undefined : boneTexture })
      gl.getExtension = getExtension
      gl.getParameter = param
      const [left, center, right] = crowd.actors
      left.position[0] = -1.5
      right.play(0)
      right.seek(1)
      const capture = () => {
        const count = crowd.pack()
        renderer.render(crowd.meshes)
        const pixels = [15, 32, 49].map((x) => {
          gl.readPixels(x, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
          return pixel[0] > 200
        })
        return [count, crowd.drawCalls, ...pixels]
      }
      const all = capture()
      center.visible = false
      const compacted = capture()
      left.dispose()
      right.visible = false
      const empty = capture()
      const divisors = attributes.map((_, i) => gl.getVertexAttrib(i, ext.VERTEX_ATTRIB_ARRAY_DIVISOR_ANGLE))
      crowd.dispose()
      crowd.dispose()
      return { all, compacted, empty, divisors, backend: crowd.paletteBackend, active: param(gl.ACTIVE_TEXTURE) === gl.TEXTURE0 }
    }
    const batch = await crowdSamples(true)
    const single = await crowdSamples(false)
    // 同一个基础着色器先画单体再画实例，两种纹理程序的属性布局不同。
    const solo = await loadGltfCrowd(renderer, source, 1, { ...options, boneTexture })
    renderer.render(solo.meshes)
    const soloBackend = solo.paletteBackend
    const texture = await crowdSamples(true, 'texture')
    solo.dispose()
    const split = await crowdSamples(true, 'split')
    const disabled = await crowdSamples(true, 'disabled')
    gl.getParameter = key => key === gl.MAX_TEXTURE_SIZE ? 8 : param(key)
    const packed = await loadGltfCrowd(renderer, source, 8, { ...options, boneTexture })
    gl.getParameter = param
    packed.actors[7].play(0)
    packed.actors[7].seek(1)
    packed.pack()
    renderer.render(packed.meshes)
    gl.readPixels(49, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    const wide = [packed.drawCalls, pixel[0] > 200]
    packed.dispose()
    // 两种材质、两批、尾批一人。切换角色组后必须重新绑定正确的页，而非重新上传。
    const pair = {
      ...source,
      meshes: [{ primitives: [0, 1].map(material => ({ ...source.meshes[0].primitives[0], material })) }],
      materials: [{}, {}],
    }
    const setTexture = gl.texSubImage2D.bind(gl)
    const removeTexture = gl.deleteTexture.bind(gl)
    const pages = new Set()
    let uploads = 0
    let released = 0
    gl.texSubImage2D = (...args) => {
      if (args[7] === gl.FLOAT && args[5] > 1) {
        pages.add(param(gl.TEXTURE_BINDING_2D))
        uploads++
      }
      setTexture(...args)
    }
    gl.deleteTexture = (handle) => {
      if (pages.has(handle)) {
        released++
      }
      removeTexture(handle)
    }
    gl.getParameter = key => key === gl.MAX_TEXTURE_SIZE ? 4 : param(key)
    const shared = await loadGltfCrowd(renderer, pair, 3, {
      ...options,
      boneTexture,
      material: (_, index) => index === 0 ? undefined : options.material(),
    })
    gl.getParameter = param
    const [a, b] = shared.meshes
    shared.actors[0].position[0] = -1.5
    shared.actors[2].position[0] = 1.5
    shared.pack()
    renderer.render(shared.meshes)
    const counts = [uploads]
    renderer.render(gpu.meshes)
    renderer.render([b])
    const lit = (x) => {
      gl.readPixels(x, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return pixel[0] > 200
    }
    const shape = [lit(15), lit(32), lit(49)]
    counts.push(uploads)
    a.dispose()
    const early = released
    shared.actors[1].visible = false
    shared.pack()
    renderer.render([b])
    shape.push(lit(15), lit(32), lit(49))
    counts.push(uploads)
    shared.dispose()
    shared.dispose()
    gl.texSubImage2D = setTexture
    gl.deleteTexture = removeTexture
    const sharing = { counts, shape, early, released, pages: pages.size }
    // 纹理 0 读取表面颜色，纹理 1 读取世界变换；上下文恢复后两者都需重建。
    const diffuse = document.createElement('canvas')
    diffuse.width = diffuse.height = 2
    const ctx = diffuse.getContext('2d')
    ctx.fillStyle = '#00ff00'
    ctx.fillRect(0, 0, 2, 2)
    data.set([0, 0, 1, 0, 0.5, 1], 23)
    source.accessors.push({ bufferView: 0, count: 3, componentType: 5126, type: 'VEC2', byteOffset: 92 })
    const primitive = source.meshes[0].primitives[0]
    primitive.attributes.TEXCOORD_0 = 5
    primitive.material = 0
    source.materials = [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }]
    source.textures = [{ source: 0 }]
    source.images = [{ uri: 'green.png' }]
    source.meshes[0].primitives.push({ ...primitive, material: 1 })
    source.materials.push(source.materials[0])
    const textured = await loadGltfCrowd(renderer, source, 2, { ...options, boneTexture, resolveImage: () => diffuse })
    textured.actors[0].position[0] = -1.5
    textured.actors[1].play(0)
    function sampleGreen(x) {
      textured.pack()
      renderer.render(textured.meshes)
      gl.readPixels(x, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return [...pixel]
    }
    const green = [sampleGreen(32)]
    const loss = gl.getExtension('WEBGL_lose_context')
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Skin texture context recovery timed out')), 3000)
      canvas.addEventListener('webglcontextlost', () => setTimeout(() => loss.restoreContext(), 0), { once: true })
      canvas.addEventListener('webglcontextrestored', () => {
        clearTimeout(timer)
        resolve()
      }, { once: true })
      loss.loseContext()
    })
    textured.actors[1].seek(1)
    green.push(sampleGreen(49))
    const recovered = textured.paletteBackend
    textured.dispose()
    for (const actor of [gpu, cpu, fallback]) {
      actor.dispose()
    }
    renderer.dispose()
    return { wide, sharing, soloBackend, green, recovered, batch, single, texture, split, disabled, frames, backend: gpu.skinning, fallback: fallback.skinning, reason: fallback.fallbackReason, attributes, error: gl.getError() }
  })
  assert.deepEqual(result.wide, [1, true])
  assert.deepEqual(result.sharing, { counts: [2, 2, 3], shape: [true, true, true, true, false, true], early: 0, released: 2, pages: 2 })
  assert.deepEqual(result.green, [[0, 255, 0, 255], [0, 255, 0, 255]])
  assert.equal(result.recovered, 'texture')
  assert.equal(result.soloBackend, 'texture')
  assert.equal(result.texture.backend, 'texture')
  assert.equal(result.split.backend, 'texture')
  assert.equal(result.disabled.backend, 'uniform')
  for (const group of [result.batch, result.single, result.texture, result.split, result.disabled]) {
    assert.equal(group.active, true)
    assert.deepEqual(group.all, [3, group === result.single ? 3 : group === result.texture ? 1 : 2, true, true, true])
    assert.deepEqual(group.compacted, [2, group === result.single ? 2 : 1, true, false, true])
    assert.deepEqual(group.empty, [0, 0, false, false, false])
    assert.ok(group.divisors.every(value => value === 0))
  }
  assert.equal(result.backend, 'gpu')
  assert.equal(result.fallback, 'cpu')
  assert.match(result.reason, /uniform/)
  assert.deepEqual(result.frames, [[true, false], [false, true], [false, true], [false, true]])
  assert.ok(result.attributes.slice(2).every(value => !value))
  assert.equal(result.error, 0)
}
