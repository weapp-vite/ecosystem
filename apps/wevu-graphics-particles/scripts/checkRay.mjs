import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { loadGltfAnimation, loadGltfCrowd, wasmAnimation } from '@wevu/pixijs/gltf'
import { rayModel } from '../benchmark/rayModel.ts'

function read(model, index) {
  const info = model.source.accessors[index]
  const view = model.source.bufferViews[info.bufferView]
  const Type = info.componentType === 5126 ? Float32Array : info.componentType === 5123 ? Uint16Array : Uint8Array
  return new Type(model.resolveBuffer(), view.byteOffset, view.byteLength / Type.BYTES_PER_ELEMENT)
}

test('all skeleton sizes drive the same indexed surfaces with four nonzero influences per vertex', () => {
  const reference = rayModel(32)
  for (const size of [32, 64, 128]) {
    const model = rayModel(size)
    const active = new Set()
    const primitives = model.source.meshes[0].primitives
    assert.equal(new Set(primitives.map(p => p.material)).size, 3)
    for (const [i, primitive] of primitives.entries()) {
      const { POSITION, JOINTS_0, WEIGHTS_0 } = primitive.attributes
      const pos = read(model, POSITION)
      assert.deepEqual(pos, read(reference, reference.source.meshes[0].primitives[i].attributes.POSITION))
      const joints = read(model, JOINTS_0)
      const weights = read(model, WEIGHTS_0)
      const indices = read(model, primitive.indices)
      for (const id of new Set(indices)) {
        assert.ok(id < pos.length / 3)
        const slots = new Set(joints.subarray(id * 4, id * 4 + 4))
        assert.equal(slots.size, 4)
        const values = weights.subarray(id * 4, id * 4 + 4)
        assert.ok(values.every(w => w > 0))
        assert.ok(Math.abs(values.reduce((a, b) => a + b, 0) - 1) < 1e-6)
        for (const joint of slots) {
          active.add(joint)
        }
      }
    }
    assert.equal(active.size, size)
    assert.ok([...active].every(j => j < size))
    assert.equal(model.triangles, reference.triangles)
    assert.ok(model.triangles > 6000)
  }
})

test('128-joint tail and fins match CPU skinning through sparse crossfades and spline translation', async () => {
  const model = rayModel(128)
  const { instance } = await WebAssembly.instantiate(readFileSync(new URL(import.meta.resolve('@wevu/pixijs/animation.wasm'))))
  const matrices = new Float32Array(instance.exports.memory.buffer, instance.exports.output(), 128 * 16)
  const streams = []
  const renderer = {
    createMesh(vertices) {
      streams.push(vertices)
      return { position: [0, 0, 0], dispose() {} }
    },
  }
  const options = { resolveBuffer: model.resolveBuffer }
  const cpu = await loadGltfAnimation(renderer, model.source, options)
  const crowd = await loadGltfCrowd(renderer, model.source, 1, { ...options, animation: wasmAnimation(() => instance) })
  assert.equal(crowd.animationBackend, 'wasm')
  const actor = crowd.actors[0]
  const tips = new Set()
  let maxError = 0
  for (let frame = 0; frame < 76; frame++) {
    for (const player of [actor, cpu]) {
      if (frame % 24 === 0) {
        player.play(frame / 24 % 3, { fade: frame ? 0.35 : 0 })
      }
      player.advance(1 / 60)
    }
    crowd.pack()
    if (frame % 5 !== 0) {
      continue
    }
    for (const [part, primitive] of model.source.meshes[0].primitives.entries()) {
      const pos = read(model, primitive.attributes.POSITION)
      const ids = read(model, primitive.attributes.JOINTS_0)
      const weights = read(model, primitive.attributes.WEIGHTS_0)
      const indices = read(model, primitive.indices)
      for (let i = 0; i < indices.length; i++) {
        const id = indices[i]
        for (let axis = 0; axis < 3; axis++) {
          let actual = 0
          for (let k = id * 4; k < id * 4 + 4; k++) {
            const p = ids[k] * 16 + axis
            actual += weights[k] * (matrices[p] * pos[id * 3] + matrices[p + 4] * pos[id * 3 + 1] + matrices[p + 8] * pos[id * 3 + 2] + matrices[p + 12])
          }
          maxError = Math.max(maxError, Math.abs(actual - streams[part][i * 6 + axis]))
        }
      }
    }
    tips.add(matrices[127 * 16 + 12])
  }
  assert.ok(tips.size > 10)
  assert.ok(maxError < 1e-5, `max position error: ${maxError}`)
  assert.equal(crowd.animationStats.calls, 77)
  crowd.dispose()
  cpu.dispose()
})
