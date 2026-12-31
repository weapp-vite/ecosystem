import assert from 'node:assert/strict'

export async function verifyScreenSpace(page) {
  const result = await page.evaluate(async () => {
    const { createPbrMesh } = await import('/studio.mjs')
    const { createScreenSpaceRenderer } = await import('/gltf.mjs')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const gl = canvas.getContext('webgl', { antialias: false })
    const renderer = createScreenSpaceRenderer(gl, 128, 128, 32)
    const quad = {
      positions: new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint16Array([0, 1, 2, 2, 3, 0]),
    }
    const floor = createPbrMesh(quad, { emissive: [0.2, 0.2, 0.2] })
    floor.rotation[0] = -Math.PI / 2
    floor.scale = [6, 6, 1]
    const wall = createPbrMesh(quad, { emissive: [3, 0, 0] })
    wall.position = [0, 1.2, 0]
    wall.scale = [1, 1.2, 1]
    const camera = { position: [0, 1.2, 5], target: [0, 1.2, 0] }
    const scene = { camera, meshes: [floor, wall], background: [0, 0, 0] }
    const bytes = new Uint8Array(4)
    function pixel(x, y) {
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
      return [...bytes]
    }
    function frame(effects) {
      renderer.render(scene, effects)
      // 地面中央、墙脚前一行、红墙中央。直接可见的墙脚在 y=37.4。
      return { mirror: pixel(64, 14), contact: pixel(64, 36), face: pixel(64, 64) }
    }
    const ssr = { strength: 0.7, distance: 6, thickness: 0.12, steps: 32 }
    const ssao = { radius: 1, strength: 3, samples: 24 }
    const volumetric = { position: [0, 1.2, 2.5], color: [0, 0, 1], radius: 0.6, density: 1, steps: 24 }
    try {
      const raw = frame()
      const reflected = frame({ ssr })
      const short = frame({ ssr: { ...ssr, distance: 1 } })
      wall.material.emissive = [0, 3, 0]
      const green = frame({ ssr })
      wall.material.emissive = [3, 0, 0]
      const contact = frame({ ssao })
      const front = frame({ volumetric })
      const combined = frame({ ssr, ssao, volumetric })
      const reset = frame()
      // 光球完全位于墙后。右侧视线不碰墙，但散射点到光源的连线仍被墙遮住。
      const behind = { volumetric: { ...volumetric, position: [0.6, 1.2, -2.5], radius: 2.4, density: 0.4 } }
      const blocked = frame(behind)
      const shadow = pixel(89, 64)
      scene.meshes = [floor]
      const clear = frame(behind)
      const lit = pixel(89, 64)
      const flat = frame({ ssao })
      camera.position = [5, 1.2, 0]
      const rotated = frame({ volumetric })
      camera.position = [0, 1.2, 5]
      scene.meshes = [floor, wall]
      renderer.release(quad)
      renderer.resize(112, 96)
      gl.viewport(8, 12, 112, 96)
      renderer.render(scene, { ssr, ssao, volumetric })
      const resized = pixel(64, 23)
      const viewport = [...gl.getParameter(gl.VIEWPORT)]
      return { raw, reflected, short, green, contact, front, combined, reset, blocked, shadow, clear, lit, flat, rotated, resized, viewport, error: gl.getError() }
    }
    finally {
      renderer.dispose()
    }
  })
  const { raw, reflected, short, green, contact, front, combined, reset, blocked, shadow, clear, lit, flat, rotated, resized, viewport, error } = result
  assert.equal(error, 0)
  assert.ok(reflected.mirror[0] > raw.mirror[0] + 35 && reflected.mirror[1] < raw.mirror[1] - 35, 'SSR reflects the red wall into the floor')
  assert.ok(green.mirror[1] > green.mirror[0] + 70, 'SSR samples the current scene color')
  assert.deepEqual(short.mirror, raw.mirror, 'A short ray cannot reach the wall')
  assert.ok(contact.contact[1] < raw.contact[1] - 8, 'SSAO darkens the wall contact')
  assert.deepEqual(flat.contact, raw.contact, 'SSAO leaves an unobstructed plane intact')
  assert.deepEqual(contact.mirror, raw.mirror)
  assert.ok(front.face[2] > raw.face[2] + 40 && rotated.face[2] < 3, 'Volume follows the camera projection')
  assert.ok(clear.face[2] > blocked.face[2] + 40, 'Scene depth clips the scattering interval')
  assert.ok(lit[2] > shadow[2] + 15, 'Indirect line of sight to the light is occluded outside the wall silhouette')
  assert.ok(combined.mirror[0] > raw.mirror[0] + 35 && combined.contact[1] < reflected.contact[1] - 2 && combined.face[2] > 40)
  assert.deepEqual(reset, raw, 'Disabled effects leave no light or occlusion behind')
  assert.ok(resized[0] > resized[1] + 70, 'Resized off-axis viewport still reflects the wall')
  assert.deepEqual(viewport, [8, 12, 112, 96])
}
