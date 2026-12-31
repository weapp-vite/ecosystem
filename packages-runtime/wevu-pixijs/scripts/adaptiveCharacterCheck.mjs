import assert from 'node:assert/strict'

export async function verifyAdaptiveCharacter(page) {
  const result = await page.evaluate(async () => {
    const { createAdvancedPbrRenderer, loadAdaptiveGltfPbrCharacter } = await import('/gltf.mjs')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const gl = canvas.getContext('webgl', { depth: true, antialias: false })
    const renderer = createAdvancedPbrRenderer(gl)
    const positions = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]
    const bytes = new Float32Array([
      ...positions,
      ...positions.map((_, i) => Number(i % 3 === 2)),
      ...positions.map((_, i) => i % 3 === 2 ? 2 : 0),
      0,
      1,
      0,
      0,
      1,
      0,
      1,
      1,
      0,
      1,
    ])
    const indices = new Uint16Array([0, 1, 2, 2, 3, 0])
    const attributes = { POSITION: 0, NORMAL: 1, TEXCOORD_0: 4 }
    const doc = {
      asset: { version: '2.0' },
      scenes: [{ nodes: [0, 2] }],
      nodes: [{ children: [1], translation: [0, 0, -1] }, { mesh: 0 }, { mesh: 1 }],
      meshes: [
        { primitives: [{ attributes, indices: 5, material: 0, targets: [{ POSITION: 2 }] }] },
        { primitives: [{ attributes, indices: 5, material: 1 }] },
      ],
      materials: [[1, 0, 0], [0, 0, 1]].map(emissiveFactor => ({
        alphaMode: 'BLEND',
        emissiveFactor,
        pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 0.5] },
      })),
      animations: [{
        channels: [{ sampler: 0, target: { node: 1, path: 'weights' } }],
        samplers: [{ input: 3, output: 3 }],
      }],
      buffers: [{ uri: 'vertices.bin', byteLength: bytes.byteLength }, { uri: 'faces.bin', byteLength: indices.byteLength }],
      bufferViews: [{ buffer: 0, byteLength: bytes.byteLength }, { buffer: 1, byteLength: indices.byteLength }],
      accessors: [
        ...[0, 48, 96].map(byteOffset => ({ bufferView: 0, type: 'VEC3', componentType: 5126, byteOffset, count: 4 })),
        { bufferView: 0, type: 'SCALAR', componentType: 5126, byteOffset: 144, count: 2 },
        { bufferView: 0, type: 'VEC2', componentType: 5126, byteOffset: 152, count: 4 },
        { bufferView: 1, type: 'SCALAR', componentType: 5123, count: 6 },
      ],
    }
    const options = { resolveBuffer: uri => uri === 'vertices.bin' ? bytes.buffer : indices.buffer }
    const camera = { position: [0, 0, 5], target: [0, 0, 0] }
    const pixel = new Uint8Array(4)
    function read(x) {
      gl.readPixels(x, 64, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return [pixel[0], pixel[2]]
    }
    let uploads = 0
    const updates = []
    const update = gl.bufferSubData.bind(gl)
    gl.bufferSubData = (...args) => {
      updates.push(args[2].byteLength)
      update(...args)
    }
    const upload = gl.bufferData.bind(gl)
    gl.bufferData = (...args) => {
      uploads++
      upload(...args)
    }
    async function run(limits) {
      const actor = await loadAdaptiveGltfPbrCharacter(doc, limits, options)
      const scene = { meshes: actor.meshes, camera }
      renderer.render(scene)
      const back = [read(64), read(88)]
      const start = uploads
      updates.length = 0
      actor.sample([{ clip: 0, time: 1, loop: false }])
      renderer.render(scene)
      const front = [read(64), read(88)]
      actor.sample([])
      renderer.render(scene)
      const restored = [read(64), read(88)]
      actor.sample([])
      renderer.render(scene)
      actor.release(renderer)
      return { back, front, restored, uploads: uploads - start, updates: updates.slice(), cpu: actor.cpuMeshes }
    }
    const cpu = await run({ jointLimit: renderer.jointLimit, influenceLimit: renderer.influenceLimit, morphLimit: 0 })
    const gpu = await run(renderer)
    renderer.dispose()
    return { cpu, gpu, error: gl.getError() }
  })
  const { cpu, gpu } = result
  assert.equal(result.error, 0)
  assert.equal(cpu.cpu, 1)
  assert.equal(gpu.cpu, 0)
  assert.equal(cpu.uploads, 0)
  assert.deepEqual(cpu.updates, [48, 48, 48, 48], 'only two changed poses should upload positions and normals')
  assert.ok(cpu.back[0][1] > cpu.back[0][0] && cpu.front[0][0] > cpu.front[0][1], 'transparent depth must follow the posed center')
  assert.ok(cpu.back[1][0] === 0 && cpu.front[1][0] > 50, 'CPU positions must move the silhouette')
  assert.deepEqual(cpu.restored, cpu.back)
  assert.deepEqual(cpu.back, gpu.back)
  assert.deepEqual(cpu.front, gpu.front)
  return result
}
