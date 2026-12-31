export async function verifyResourceBudget(page) {
  return page.evaluate(async () => {
    const { createSpriteBatch2D, createInstancedSpriteBatch2D, createParticleBatch2D } = await import('/2d.mjs')
    const { createDenseWorld3D, createInterpolatedRigidBatch3D, createRigidBatch3D, packRigidInstances3D } = await import('/physics.mjs')
    const { createRenderer3D, createShader3D, createMaterial3D } = await import('/3d.mjs')
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl')
    const angle = gl?.getExtension('ANGLE_instanced_arrays')
    if (!angle) {
      throw new Error('Resource budget requires WebGL1 and ANGLE_instanced_arrays')
    }
    const sheet = document.createElement('canvas')
    sheet.width = sheet.height = 4
    const ink = sheet.getContext('2d')
    ink.fillStyle = '#fff'
    ink.fillRect(0, 0, 4, 4)
    const count = 1000
    const pixel = new Uint8Array(4)
    const created = { Program: 0, Shader: 0, Buffer: 0, Texture: 0 }
    const released = { ...created }
    const peakBytes = {}
    let frames = 0
    let scenario
    let draws = 0
    let submitted = 0
    let drawPath
    let uploads = 0
    let bytes = 0
    let writes = 0
    let bufferDataCalls = 0
    let registrations = 0
    let warm = false
    function check(ok, message) {
      if (!ok) {
        throw new Error(`${scenario}: ${message}`)
      }
    }
    function checkGL() {
      const error = gl.getError()
      check(error === gl.NO_ERROR && !gl.isContextLost(), `WebGL error ${error}`)
    }
    // 仅观察这个画布的原生调用，按句柄核销，不能用重复删除抵消泄漏。
    function observe(target, method, record) {
      const native = target[method].bind(target)
      target[method] = (...args) => {
        const result = native(...args)
        record(result, ...args)
        return result
      }
    }
    const handles = new Map()
    const deleted = new Set()
    for (const kind of Object.keys(created)) {
      observe(gl, `create${kind}`, (handle) => {
        check(!warm && handle, `unexpected create${kind}`)
        handles.set(handle, kind)
        created[kind]++
      })
      observe(gl, `delete${kind}`, (_, handle) => {
        check(!warm && handles.get(handle) === kind && !deleted.has(handle), `unexpected delete${kind}`)
        deleted.add(handle)
        released[kind]++
      })
    }
    const listeners = new Map()
    observe(canvas, 'addEventListener', (_, type, listener, options) => {
      check(!warm && !listeners.has(type), `unexpected addEventListener(${type})`)
      listeners.set(type, { listener, capture: options === true || !!options?.capture })
      registrations++
    })
    observe(canvas, 'removeEventListener', (_, type, listener, options) => {
      const entry = listeners.get(type)
      check(!warm && entry && entry.listener === listener && entry.capture === (options === true || !!options?.capture), `unmatched removeEventListener(${type})`)
      listeners.delete(type)
    })
    for (const name of ['texImage2D', 'texSubImage2D']) {
      observe(gl, name, () => {
        uploads++
      })
    }
    for (const name of ['bufferData', 'compileShader', 'linkProgram']) {
      observe(gl, name, () => {
        if (name === 'bufferData') {
          bufferDataCalls++
        }
        check(!warm, `unexpected ${name}`)
      })
    }
    observe(gl, 'bufferSubData', (_, target, offset, data) => {
      bytes += data.byteLength
      writes++
    })
    for (const name of ['drawArrays', 'drawElements']) {
      observe(gl, name, (_, mode, startOrCount) => {
        draws++
        drawPath = name
        submitted = startOrCount
      })
      observe(angle, `${name}InstancedANGLE`, (_, ...args) => {
        draws++
        drawPath = 'instanced'
        submitted = args.at(-1)
      })
    }

    function exercise(owner, render, move, budget) {
      owner.resize(32, 32)
      function frame(label, update, limit) {
        const before = draws
        const images = uploads
        bytes = writes = 0
        update?.()
        render()
        check(draws === before + 1, `${label}: ${draws - before} draws`)
        frames++
        // 初始化会单独试绘一个实例；仅对实际帧检查提交量。
        if (scenario === 'indexed') {
          check(drawPath === 'drawElements' && submitted === 6 * count, 'incomplete indexed draw')
        }
        else if (scenario !== 'mesh') {
          check(drawPath === 'instanced' && submitted === count, 'incomplete instanced draw')
        }
        const center = scenario === 'mesh'
        gl.readPixels(center ? 16 : 2, center ? 16 : 29, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
        checkGL()
        check(pixel[0] > 0 && pixel[3] > 0, `${label}: empty output`)
        if (warm) {
          check(uploads === images, `${label}: repeated texture upload`)
          check(limit ? writes === 1 && bytes > 0 && bytes <= limit * count : writes === 0, `${label}: ${writes} writes, ${bytes} bytes`)
          peakBytes[label] = Math.max(peakBytes[label] ?? 0, bytes)
        }
      }
      frame('initial')
      check(listeners.has('webglcontextlost') && listeners.has('webglcontextrestored'), 'missing recovery listeners')
      warm = true
      for (let step = 1; step <= 2; step++) {
        frame(scenario, () => move(step), budget)
        if (scenario === 'particles') {
          frame('orbit', () => {
            owner.time = step
          }, 0)
        }
      }
      warm = false
      owner.dispose()
      checkGL()
      check(!listeners.size, `retained listeners: ${[...listeners.keys()]}`)
      for (const [handle, kind] of handles) {
        check(deleted.has(handle) && !gl[`is${kind}`](handle), `retained ${kind}`)
      }
      warm = true
      owner.dispose()
      warm = false
      checkGL()
      handles.clear()
      deleted.clear()
    }

    // 所有实例都落在画布内，后续加入视口剔除时仍能证实实际提交数量。
    function column(i) {
      return (i % 8) * 4
    }
    const shader = createShader3D({
      fragment: 'uniform float gain; vec3 shadeColor(vec3 c) { return c * gain; }',
    })
    const factories = { indexed: createSpriteBatch2D, instanced: createInstancedSpriteBatch2D, particles: createParticleBatch2D }
    for (let cycle = 0; cycle < 3; cycle++) {
      // 后两个实例投影到同一像素，交换前后深度应改变可见颜色。
      scenario = 'rigid3D'
      const world = createDenseWorld3D({ cellSize: 1 })
      const bodies = Array.from({ length: 1998 }, (_, i) => world.add({ radius: 0.02, position: [(i % 45) / 45 + 1, (i % 31) / 31, 0] }))
      const ball = world.add({ radius: 0.45, position: [0, 0, 1] })
      const box = world.add({ halfSize: [0.45, 0.45, 0.45], position: [0, 0, -1] })
      bodies.push(ball, box)
      const rigid = createRigidBatch3D(canvas, bodies)
      rigid.resize(64, 64)
      function drawRigid(front) {
        const before = draws
        bytes = writes = 0
        rigid.pack()
        rigid.draw()
        gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
        checkGL()
        check(draws === before + 1 && drawPath === 'instanced' && submitted === 2000, 'missing rigid instances')
        check(writes === 1 && bytes === 128000, 'unexpected rigid upload')
        check(front ? pixel[0] > pixel[2] : pixel[2] > pixel[0], 'stale rigid depth or missing shape')
        frames++
        peakBytes.rigid3D = bytes
      }
      warm = true
      drawRigid(true)
      world.move(ball, [0, 0, -2])
      drawRigid(false)
      warm = false
      rigid.dispose()
      const external = createRigidBatch3D(canvas, bodies.length)
      external.resize(64, 64)
      const stream = new Float32Array(bodies.length * 16)
      packRigidInstances3D(bodies, stream)
      external.pack(undefined, stream)
      bytes = writes = 0
      external.draw()
      stream.fill(0)
      external.draw()
      gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      check(writes === 1 && bytes === 128000 && pixel[2] > pixel[0], 'stale or reuploaded worker frame')
      world.move(ball, [0, 0, 1])
      packRigidInstances3D(bodies, stream)
      external.pack(undefined, stream)
      external.draw()
      gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      check(writes === 2 && pixel[0] > pixel[2], 'missing worker frame update')
      checkGL()
      external.dispose()
      const tween = createInterpolatedRigidBatch3D(canvas, 1)
      tween.resize(64, 64)
      tween.setShapes(new Float32Array([0.45, 0.1, 0.1, 0]))
      const pose = (x, w) => new Float32Array([x, 0, 0, 0, 0, 0, w])
      tween.pack(undefined, pose(-1, 1))
      tween.pack(undefined, pose(1, -1))
      writes = 0
      function atCenter(alpha) {
        tween.draw(alpha)
        gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
        return pixel[2] > 50
      }
      check(!atCenter(0) && atCenter(0.5) && !atCenter(1), 'incorrect shortest-arc midpoint')
      check(!writes, 'interpolation uploaded a repeated snapshot')
      tween.pack(undefined, pose(0, 1))
      check(!atCenter(0) && atCenter(1) && writes === 1, 'wrong pose slot after swap')
      tween.draw(1, 0)
      gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      check(pixel[0] > 240 && pixel[1] > 220 && pixel[2] < 90, 'missing selected body highlight')
      check(atCenter(1) && pixel[0] < 200 && writes === 1, 'highlight retained or pose reuploaded')
      tween.draw(1, -1, 0)
      gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      check(pixel[0] > 220 && pixel[1] < 120 && pixel[2] > 220, 'second finger highlight missing')
      check(atCenter(1) && pixel[0] < 200 && writes === 1, 'second highlight stale after release')
      tween.dispose()
      checkGL()
      // 第八个属性在施力掩码和屏幕三角形之间切换，覆盖后仍必须能画回原实例。
      const feedback = createInterpolatedRigidBatch3D(canvas, 1, true)
      feedback.resize(64, 64)
      feedback.setShapes(new Float32Array([0.5, 0.5, 0.5, 0]))
      feedback.pack(undefined, pose(0, 1))
      feedback.draw()
      const color = () => {
        gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
        return [...pixel]
      }
      const original = color()
      writes = 0
      feedback.setCamera({ position: [2, 0, 5], target: [2, 0, 0] })
      feedback.draw()
      check(color()[2] < 50, 'camera-only draw retained the old projection')
      feedback.setCamera({})
      feedback.draw()
      check(!writes && color().every((c, i) => c === original[i]), 'camera change reuploaded poses or failed to reset')
      const frame = {
        mask: new Uint8Array([1]),
        strength: 1,
        vertices: new Float32Array([-1, -1, 1, 1, 1, -1, 1, 1, 0, 1, 1, 1]),
        used: 0,
      }
      writes = 0
      feedback.draw(1, -1, -1, { ...frame, maxX: -0.2 })
      check(color()[2] < 50, 'cut layer was still visible')
      feedback.draw(1, -1, -1, { ...frame, nearDepth: 6 })
      check(color()[2] < 50, 'tracking foreground still visible')
      const lens = { left: 0, top: 0, size: 0.375, x: 0.5, y: 0.5, zoom: 4 }
      feedback.draw(1, -1, -1, { ...frame, mask: undefined, lens })
      gl.readPixels(12, 52, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      check(pixel[2] > 100 && !gl.isEnabled(gl.SCISSOR_TEST), 'magnified frame missing or scissor leaked')
      check(color()[2] > 100, 'lens cleared the main viewport')
      const outline = { ...frame, mask: undefined, lens, used: 12, vertexVersion: 1 }
      const uploadsBeforeLens = bufferDataCalls
      feedback.draw(1, -1, -1, outline)
      feedback.draw(1, -1, -1, outline)
      check(bufferDataCalls === uploadsBeforeLens + 1, 'stationary lens vertex upload')
      outline.vertices[0] = -0.5
      outline.vertexVersion++
      feedback.draw(1, -1, -1, outline)
      check(bufferDataCalls === uploadsBeforeLens + 2, 'lens movement ignored')
      feedback.draw(1, -1, -1, { ...frame, contacts: new Uint8Array([2]) })
      const contact = color()
      check(contact[0] > contact[2] && contact[2] > contact[1], 'multi-contact heat missing')
      feedback.draw()
      check(color().every((c, i) => c === original[i]), 'debug tint survived exit')
      writes = 0
      const before = draws
      feedback.draw(1, -1, -1, frame)
      const hot = color()
      check(hot[0] > hot[2] && hot[1] > hot[2], 'missing force highlight')
      frame.used = 12
      feedback.draw(1, -1, -1, frame)
      const purple = color()
      check(purple[2] > 230 && purple[1] < 150, 'overlay obscured by depth')
      frame.used = 0
      feedback.draw(1, -1, -1, frame)
      check(color().every((c, i) => c === hot[i]), 'overlay corrupted instance attributes')
      feedback.draw()
      check(color().every((c, i) => c === original[i]), 'stale force tint')
      check(writes === 1 && draws - before === 5, 'unexpected idle overlay or redundant force upload')
      feedback.dispose()
      checkGL()
      check(!listeners.size, 'retained rigid listeners')
      for (const [handle, kind] of handles) {
        check(deleted.has(handle) && !gl[`is${kind}`](handle), `retained ${kind}`)
      }
      handles.clear()
      deleted.clear()
      for (const path of ['indexed', 'instanced', 'particles', 'mesh']) {
        scenario = path
        const start = { ...created }
        const images = uploads
        if (scenario === 'mesh') {
          const renderer = createRenderer3D(canvas, { contextRecovery: true })
          const material = createMaterial3D(shader, { gain: 1 })
          const meshes = [renderer.createPlane({ material, texture: sheet })]
          exercise(renderer, () => renderer.render(meshes), (step) => {
            material.uniforms.gain = 1 - step / 4
          }, 0)
        }
        else {
          const batch = factories[scenario](canvas, sheet, { capacity: count })
          check(batch.backend === (scenario === 'indexed' ? 'indexed' : 'instanced'), `unexpected backend ${batch.backend}`)
          if (scenario === 'particles') {
            batch.count = count
            for (let i = 0; i < count; i++) {
              batch.x[i] = column(i)
              batch.setOrbit(i, 0.5, 1)
            }
            exercise(batch, () => batch.render(), (step) => {
              batch.y.fill(step / 2)
              batch.commit()
            }, 16)
          }
          else {
            const sprites = Array.from({ length: count }, (_, i) => {
              const sprite = batch.add()
              sprite.x = column(i)
              return sprite
            })
            exercise(batch, () => batch.render(), (step) => {
              for (const sprite of sprites) {
                sprite.y = step / 2
              }
            }, scenario === 'indexed' ? 80 : 32)
          }
        }
        for (const kind of Object.keys(created)) {
          check(created[kind] > start[kind], `no ${kind} exercised`)
        }
        check(uploads > images, 'missing texture upload')
      }
    }
    return { created, released, registrations, frames, draws, uploads, peakBytes, count }
  })
}
