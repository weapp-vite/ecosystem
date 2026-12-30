import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import process from 'node:process'
import { chromium } from 'playwright'
import { verifyTargets } from './renderTargetCheck.mjs'
import { verifyRigs } from './rigCheck.mjs'

const browser = await chromium.launch({ channel: process.env.WEVU_GRAPHICS_BROWSER_CHANNEL, args: ['--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(msg.text())
    }
  })
  // 本机安全源让支持 WebGPU 的浏览器启用原生接口，测试资源不经网络。
  await page.route('http://localhost/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') {
      return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    }
    if (!/^\/[\w.-]+\.mjs$/.test(path)) {
      return route.fulfill({ status: 204 })
    }
    return route.fulfill({ contentType: 'text/javascript', body: await readFile(new URL(`../dist${path}`, import.meta.url)) })
  })
  await page.goto('http://localhost/')
  console.log('Rig pixels:', JSON.stringify(await verifyRigs(page)))
  console.log('FBO pixels:', JSON.stringify(await verifyTargets(page)))
  const result = await page.evaluate(async () => {
    const { createMeshSurface3D, createCinemaTarget, createSkyMap } = await import('/graphics.mjs')
    const { rasterizeSvg2D } = await import('/svg.mjs')
    const { createPbrMesh } = await import('/studio.mjs')
    const canvas = () => Object.assign(document.createElement('canvas'), { width: 80, height: 80 })
    const probe = canvas().getContext('2d', { willReadFrequently: true })
    const svg = rasterizeSvg2D(probe, `<svg viewBox="0 0 40 40">
      <defs><linearGradient id="g"><stop offset="0" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/></linearGradient></defs>
      <g transform="translate(4,4) scale(2)"><path fill="url(#g)" d="M0 0h16v16H0z"/></g>
      <circle cx="20" cy="20" r="4" fill="#00ff00"/></svg>`)
    function sample(x, y) {
      const offset = (x + y * svg.width) * 4
      return [...svg.rgba.subarray(offset, offset + 4)]
    }
    const geometry = {
      positions: new Float32Array([-1.75, -1.75, 0, 1.75, -1.75, 0, 0, 1.75, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint16Array([99, 0, 1, 2]).subarray(1),
    }
    const outputs = []
    const platforms = ['webgl', 'webgl2']
    if (await navigator.gpu?.requestAdapter()) {
      platforms.push('webgpu')
    }
    for (const backend of platforms) {
      const c = canvas()
      const surface = await createMeshSurface3D(c, geometry, backend)
      const pixel = () => {
        surface.render()
        probe.drawImage(c, 0, 0, 80, 80)
        return [...probe.getImageData(40, 40, 1, 1).data]
      }
      surface.color = [1, 0, 0]
      const first = pixel()
      c.width = 160
      surface.position[0] = 3
      const moved = pixel()
      surface.position[0] = 0
      surface.color = [0, 1, 0]
      const resized = pixel()
      surface.dispose()
      surface.dispose()
      let retired = false
      try {
        surface.render()
      }
      catch (error) {
        retired = /disposed/.test(error.message)
      }
      outputs.push({ backend: surface.backend, first, moved, resized, retired })
    }
    // 用真正的 Worker 取得独立设备，画布在转移后没有 ownerDocument。
    let workerPixels
    if (platforms.includes('webgpu') && typeof OffscreenCanvas !== 'undefined') {
      const url = URL.createObjectURL(new Blob([`
        import { createMeshSurface3D } from "${location.origin}/graphics.mjs";
        self.onmessage = async ({ data: { canvas, geometry } }) => {
          try {
            const surface = await createMeshSurface3D(canvas, geometry, 'webgpu');
            surface.color = [1, 0, 0];
            surface.render();
            const frame = canvas.transferToImageBitmap();
            self.postMessage({ frame, backend: surface.backend }, [frame]);
            surface.dispose();
          } catch (error) {
            self.postMessage({ error: String(error) });
          }
        };
      `], { type: 'text/javascript' }))
      const worker = new Worker(url, { type: 'module' })
      try {
        const { frame, backend } = await new Promise((resolve, reject) => {
          worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data)
          worker.onerror = e => reject(new Error(e.message))
          const target = new OffscreenCanvas(80, 80)
          worker.postMessage({ canvas: target, geometry }, [target])
        })
        probe.drawImage(frame, 0, 0)
        frame.close()
        workerPixels = { backend, center: [...probe.getImageData(40, 40, 1, 1).data] }
      }
      finally {
        worker.terminate()
        URL.revokeObjectURL(url)
      }
    }
    const { createSdfText2D } = await import('/effects.mjs')
    const post = []
    for (const backend of ['webgl', 'webgl2']) {
      const gl = canvas().getContext(backend)
      // 同一像素通过两张红通道图与一张 glTF B/G 合图绘制。切换回旧材质，检查状态没有泄漏。
      const { createPbrRenderer } = await import('/studio.mjs')
      const surface = createPbrRenderer(gl, 32)
      const quad = createPbrMesh({ ...geometry, uvs: new Float32Array([0, 0, 1, 0, 0.5, 1]) })
      const texture = (r, g, b) => ({ width: 1, height: 1, pixels: new Uint8Array([r, g, b, 255]) })
      const split = { metallicMap: texture(198, 0, 0), roughnessMap: texture(142, 0, 0) }
      const combined = { metallicRoughnessMap: texture(5, 142, 198) }
      const values = new Uint8Array(4)
      function samplePbr(material) {
        quad.material = material
        surface.render({ meshes: [quad], camera: { position: [0, 0, 5] }, directional: { direction: [0.3, 0, -1], color: [3, 1, 0.5] } })
        gl.readPixels(40, 40, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, values)
        return [...values]
      }
      const metal = samplePbr(split)
      const single = samplePbr(combined)
      const swapped = samplePbr({ metallicRoughnessMap: texture(5, 198, 142) })
      const flat = samplePbr({ ...combined, normalMap: texture(252, 128, 155) })
      const again = samplePbr(split)
      // 两片带局部顶点偏移的彩色玻璃。交换输入不可改变结果；相机换面应反转前后关系。
      const near = createPbrMesh(quad.geometry, { alphaMode: 'BLEND', baseColor: [1, 0, 0], opacity: 0.6 })
      const far = createPbrMesh({
        ...quad.geometry,
        positions: quad.geometry.positions.map((x, i) => i % 3 === 2 ? x - 1 : x),
      }, { alphaMode: 'BLEND', baseColor: [0, 0, 1], opacity: 0.6 })
      const layers = (meshes, position = [0, 0, 4]) => {
        surface.render({ meshes, camera: { position, target: [0, 0, 0] }, environment: { sky: [2, 2, 2], horizon: [1, 1, 1], ground: [2, 2, 2] } })
        gl.readPixels(40, 40, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, values)
        return [...values]
      }
      const front = layers([near, far])
      const reversed = layers([far, near])
      const back = layers([near, far], [0, 0, -4])
      const equal = createPbrMesh(quad.geometry, far.material)
      equal.position = [-1 / 32, 0, 3 / 32]
      // 斜视相机下 3 * (-1/32) + 3/32 = 0。等深时后提交的网格必须在上层。
      const blueLast = layers([near, equal], [3, 0, 1])
      const redLast = layers([equal, near], [3, 0, 1])
      const pane = createPbrMesh(quad.geometry, { baseColor: [0, 1, 0], alphaMode: 'OPAQUE', opacity: 0 })
      pane.position[2] = 0.25
      const blocked = layers([near, far, pane])
      const solid = layers([pane])
      pane.material.alphaMode = 'MASK'
      pane.material.baseColorMap = { width: 1, height: 1, pixels: new Uint8Array([255, 255, 255, 128]) }
      pane.material.opacity = 0.5
      const hole = layers([near, pane, far])
      pane.material.alphaCutoff = 0
      const filled = layers([far, pane, near])
      const restored = gl.getParameter(gl.DEPTH_WRITEMASK) && !gl.isEnabled(gl.BLEND)
      // 顶点色按线性分量参与光照，顶点透明度同时控制颜色与深度裁切。
      const colors = new Float32Array([1, 0, 0, 0.25, 1, 0, 0, 0.25, 1, 0, 0, 0.25])
      const tinted = createPbrMesh({ ...geometry, colors }, { alphaMode: 'MASK', alphaCutoff: 0.5 })
      const tintHole = layers([tinted])
      tinted.material.alphaCutoff = 0.2
      const tint = layers([tinted])
      const uncolored = layers([createPbrMesh(geometry)])
      const pixels = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255])
      const tiled = createPbrMesh({ ...geometry, uvs: new Float32Array([1.1, 0, 1.1, 0, 1.1, 0]) })
      function stripe(wrapS) {
        tiled.material.baseColorMap = { width: 2, height: 1, pixels, sampler: { wrapS, minFilter: gl.NEAREST, magFilter: gl.NEAREST } }
        return layers([tiled])
      }
      const repeat = stripe(gl.REPEAT)
      const mirror = stripe(gl.MIRRORED_REPEAT)
      surface.dispose()
      const cinema = createCinemaTarget(gl, 80, 80, 32)
      cinema.capture({ meshes: [createPbrMesh(geometry)], camera: { position: [0, 0, 5] }, background: [0, 0, 0], directional: { direction: [0, 0, -1], color: [2, 1, 0.5] } })
      const value = (passes) => {
        cinema.present(passes)
        const bytes = new Uint8Array(80 * 80 * 4)
        gl.readPixels(0, 0, 80, 80, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
        return bytes.reduce((sum, x, i) => i % 4 === 3 ? sum : sum + x, 0)
      }
      const raw = value([])
      const film = value([{ type: 'ssao', radius: 1, strength: 1 }, { type: 'dof', focus: 2, range: 2, radius: 3 }, { type: 'bloom', threshold: 0.1, radius: 4, strength: 1 }, { type: 'fxaa' }])
      const restore = value([])
      // 同一个颜色目标要保留点光和全景，且天空不应遮住景深背景。
      const camera = { position: [0, 0, 5], target: [0, 0, 0] }
      const lights = [{ position: [0, 0, 3], color: [40, 0, 0] }]
      const environment = { map: createSkyMap({ width: 2, height: 1, pixels: new Float32Array([0, 0, 1, 0, 0, 1]) }) }
      const subject = createPbrMesh(quad.geometry)
      function photograph(options, passes = [], x = 40) {
        cinema.capture({ meshes: [subject], camera, ...options })
        cinema.present(passes)
        gl.readPixels(x, 40, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, values)
        return [...values]
      }
      const point = photograph({ lights })
      const sky = photograph({ environment }, [], 0)
      const skyFilm = photograph({ environment, lights }, [{ type: 'ssao', radius: 0.5, strength: 1 }, { type: 'fxaa' }])
      // 用纯绿解析照明叠加红色点光，切换回全景后不应残留解析天空或灯表。
      const green = [0, 2, 0]
      const studio = { sky: green, ground: green, horizon: green }
      const gradient = photograph({ environment: studio, lights: [] })
      const combinedLight = photograph({ environment: studio, lights }, [{ type: 'fxaa' }])
      const skyAgain = photograph({ environment, lights }, [{ type: 'ssao', radius: 0.5, strength: 1 }, { type: 'fxaa' }])
      const lightOff = photograph({ lights: [] })
      // 一张灰色自发光贴图的 sRGB 128 在线性空间约为 0.216；映射到显示空间后约为 117。
      const unlit = { emissive: [1, 0, 0], emissiveMap: texture(128, 128, 128) }
      const occlusion = texture(0, 255, 255)
      subject.material = unlit
      const emission = photograph({})
      subject.material = { ...unlit, occlusionMap: occlusion }
      const darkSky = photograph({ environment })
      subject.material = { occlusionMap: occlusion }
      const directOnly = photograph({ lights, environment: studio })
      subject.material.occlusionStrength = 0
      const restoredSky = photograph({ environment: studio })
      subject.material = { occlusionMap: occlusion, metallicRoughnessMap: occlusion }
      const packedBlack = photograph({ environment: studio })
      subject.material = {}
      const reset = photograph({ environment: studio })
      const fbo = gl.createFramebuffer()
      function readDepth(meshes = [near, pane, far]) {
        cinema.capture({ meshes, camera, lights, environment })
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, cinema.depth, 0)
        gl.readPixels(40, 40, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, values)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        return 1000 / 255 * (values[0] + (values[1] + values[2] / 255) / 255)
      }
      const covered = readDepth()
      pane.material.alphaCutoff = 0.5
      const open = readDepth()
      const solidDepth = readDepth([tinted])
      tinted.material.alphaCutoff = 0.5
      const holeDepth = readDepth([tinted])
      gl.deleteFramebuffer(fbo)
      cinema.dispose()
      // 在偏移的离屏视口绘制，不清除原画面；两次绘制共享图集且跨越批次边界。
      const labelTarget = gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, labelTarget)
      const color = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, color)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 80, 80, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0)
      gl.viewport(8, 10, 64, 56)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      const font = createSdfText2D(gl, { I: { advance: 4, strokes: [[2, 1, 2, 5]] } }, { radius: 0.5, capacity: 1 })
      const advance = font.draw('II', 6, 6, { scale: 8, color: 0xFF0000, outline: 0.5, outlineColor: 0x00FF00, alpha: 0.5 })
      font.draw('I', 0, 0, { scale: 2, color: 0x0000FF })
      function at(x, y) {
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, values)
        return [...values]
      }
      const label = {
        advance,
        fill: at(30, 36),
        stroke: at(35, 36),
        other: at(62, 36),
        small: at(12, 60),
        empty: at(44, 36),
        current: gl.getParameter(gl.FRAMEBUFFER_BINDING) === labelTarget,
      }
      font.dispose()
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.deleteFramebuffer(labelTarget)
      gl.deleteTexture(color)
      post.push({ backend, emission, darkSky, directOnly, restoredSky, packedBlack, reset, label, raw, film, restore, metal, single, swapped, flat, again, front, reversed, back, blueLast, redLast, blocked, solid, hole, filled, restored, point, sky, skyFilm, gradient, combinedLight, skyAgain, lightOff, tintHole, tint, uncolored, mirror, repeat, solidDepth, holeDepth, covered, open, error: gl.getError() })
    }
    return { svg: [sample(0, 0), sample(10, 10), sample(40, 40), sample(69, 10)], outputs, post, workerPixels }
  })
  assert.equal(result.svg[0][3], 0)
  assert.ok(result.svg[1][0] > 230 && result.svg[3][2] > 230)
  assert.deepEqual(result.svg[2], [0, 255, 0, 255])
  for (const { first, moved, resized, retired } of result.outputs) {
    assert.ok(first[0] > 110 && first[1] < 5 && resized[1] > 110 && resized[0] < 5, JSON.stringify(result))
    assert.deepEqual(moved, [16, 25, 47, 255])
    assert.equal(retired, true)
  }
  if (result.outputs.some(output => output.backend === 'webgpu')) {
    assert.equal(result.workerPixels?.backend, 'webgpu')
    assert.deepEqual(result.workerPixels.center, result.outputs.find(output => output.backend === 'webgpu').first)
  }
  for (const pass of result.post) {
    assert.ok(pass.raw > 0 && pass.raw !== pass.film && pass.restore === pass.raw && !pass.error, JSON.stringify(pass))
    assert.deepEqual(pass.single, pass.metal)
    assert.deepEqual(pass.again, pass.metal)
    assert.ok(pass.point[0] > 120 && pass.lightOff[0] < 5, JSON.stringify(pass))
    assert.ok(pass.gradient[0] < 5 && pass.gradient[1] > 110, JSON.stringify(pass))
    assert.ok(pass.combinedLight[0] > 120 && pass.combinedLight[1] > 110 && pass.combinedLight[2] < 5, JSON.stringify(pass))
    assert.deepEqual(pass.skyAgain, pass.skyFilm)
    assert.ok(pass.emission[0] > 112 && pass.emission[0] < 120 && pass.emission[1] === 0, JSON.stringify(pass))
    assert.deepEqual(pass.darkSky, pass.emission)
    assert.deepEqual(pass.directOnly, pass.point)
    assert.deepEqual(pass.restoredSky, pass.gradient)
    assert.deepEqual(pass.packedBlack, [0, 0, 0, 255])
    assert.deepEqual(pass.reset, pass.gradient)
    const { label } = pass
    assert.ok(label.current && label.advance === 64, JSON.stringify(label))
    assert.ok(Math.abs(label.fill[0] - 128) <= 1 && !label.fill[1] && label.fill[0] === label.fill[3], JSON.stringify(label))
    assert.deepEqual(label.other, label.fill)
    assert.ok(!label.stroke[0] && Math.abs(label.stroke[1] - 128) <= 1, JSON.stringify(label))
    assert.ok(label.small[2] > 200 && !label.small[0], JSON.stringify(label))
    assert.deepEqual(label.empty, [0, 0, 0, 0])
    assert.ok(pass.sky[2] > 110 && pass.sky[0] < 5 && pass.skyFilm[0] > 110 && pass.skyFilm[2] > 20, JSON.stringify(pass))
    assert.ok(pass.tint[0] > 100 && pass.tint[1] < 80 && pass.tintHole[0] < 40 && pass.uncolored[1] > 100, JSON.stringify(pass))
    assert.ok(pass.repeat[0] > pass.repeat[1] + 80 && pass.mirror[1] > pass.mirror[0] + 80, JSON.stringify(pass))
    assert.ok(Math.abs(pass.solidDepth - 5) < 0.01 && pass.holeDepth === 1000, JSON.stringify(pass))
    assert.deepEqual(pass.front, pass.reversed)
    assert.deepEqual(pass.hole, pass.front)
    assert.ok(pass.front[0] > pass.front[2] + 20 && pass.front[2] > 20 && pass.front[3] === 255, JSON.stringify(pass))
    assert.ok(pass.back[2] > pass.back[0] + 20, JSON.stringify(pass))
    assert.ok(pass.blueLast[2] > pass.blueLast[0] && pass.redLast[0] > pass.redLast[2], JSON.stringify(pass))
    assert.deepEqual(pass.blocked, pass.solid)
    assert.deepEqual(pass.filled, pass.solid)
    assert.ok(pass.restored && Math.abs(pass.covered - 4.75) < 0.01 && pass.open === 1000, JSON.stringify(pass))
    assert.notDeepEqual(pass.single, pass.swapped)
    assert.notDeepEqual(pass.single, pass.flat)
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify(result))
}
finally {
  await browser.close()
}
