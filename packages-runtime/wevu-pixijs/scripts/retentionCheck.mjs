import assert from 'node:assert/strict'

/** 模拟业务仍保留销毁后的句柄。跨任务触发 Chromium GC，检查大对象而非进程 RSS。 */
export async function verifyRetention(page) {
  const session = await page.context().newCDPSession(page)
  try {
    await page.evaluate(async () => {
      const { createSpriteBatch2D, createInstancedSpriteBatch2D, createParticleBatch2D } = await import('/2d.mjs')
      const { createRenderer3D, createLitMaterial3D } = await import('/3d.mjs')
      const retained = []
      const refs = []
      const observed = new WeakSet()
      function watch(name, value) {
        if (!observed.has(value)) {
          observed.add(value)
          refs.push([name, new WeakRef(value)])
        }
      }
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 16
      const gl = canvas.getContext('webgl')
      watch('canvas', canvas)
      const upload = gl.bufferSubData.bind(gl)
      gl.bufferSubData = (target, offset, view) => {
        watch('uploaded buffer', view.buffer)
        upload(target, offset, view)
      }
      const factories = { createSpriteBatch2D, createInstancedSpriteBatch2D, createParticleBatch2D }
      for (const [name, create] of Object.entries(factories)) {
        const sheet = document.createElement('canvas')
        sheet.width = sheet.height = 8
        sheet.getContext('2d').fillRect(0, 0, 8, 8)
        const restored = () => sheet.width
        watch(`${name}:sheet`, sheet)
        watch(`${name}:callback`, restored)
        const timing = () => sheet.height
        watch(`${name}:timing`, timing)
        const batch = create(canvas, sheet, { capacity: 16384, onRestored: restored, onTiming: timing })
        if ('setOrbit' in batch) {
          batch.count = 1
          watch('particles:planes', batch.x.buffer)
        }
        else {
          batch.add()
        }
        batch.render()
        batch.dispose()
        retained.push(batch)
      }
      const recovery = { onRestored() {} }
      watch('renderer:recovery', recovery)
      const renderer = createRenderer3D(canvas, { contextRecovery: recovery })
      const material = createLitMaterial3D({ ambient: [1, 1, 1] })
      const mesh = renderer.createBox({ material })
      watch('mesh:material', material)
      mesh.dispose()
      const planeMaterial = createLitMaterial3D({ ambient: [0, 1, 1] })
      const plane = renderer.createPlane({ material: planeMaterial })
      watch('renderer:material', planeMaterial)
      renderer.render([plane])
      renderer.dispose()
      retained.push(renderer, mesh, plane)
      globalThis.graphicsRetention = { retained, refs }
    })
    await session.send('HeapProfiler.collectGarbage')
    const report = await page.evaluate(() => {
      const { refs } = globalThis.graphicsRetention
      return { checked: refs.length, live: refs.filter(([, ref]) => ref.deref()).map(([name]) => name) }
    })
    assert.deepEqual(report.live, [], 'Disposed handles still retain graphics data')
    console.log(`Disposed graphics handles: ${report.checked} weak references cleared`)
  }
  finally {
    try {
      await page.evaluate(() => Reflect.deleteProperty(globalThis, 'graphicsRetention'))
    }
    finally {
      await session.detach()
    }
  }
}
