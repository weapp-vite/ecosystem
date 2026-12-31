import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stdout } from 'node:process'
import { brotliDecompressSync } from 'node:zlib'
import { createCrowdLod, loadGltfCrowd, wasmAnimation } from '@wevu/pixijs/gltf'

const file = new URL('../native/assets/animation.wasm', import.meta.url)
const bytes = readFileSync(file)
assert.deepEqual(brotliDecompressSync(readFileSync(new URL(`${file.href}.br`))), bytes)
const kernel = new WebAssembly.Module(bytes)
assert.deepEqual(WebAssembly.Module.imports(kernel), [])
const instance = new WebAssembly.Instance(kernel)
const output = new Float32Array(instance.exports.memory.buffer, instance.exports.output())
const binary = new ArrayBuffer(1024)
const accessors = []
let cursor = 0
function add(type, values, u8 = false) {
  const width = { VEC3: 3, VEC4: 4, MAT4: 16, SCALAR: 1 }[type]
  const index = accessors.length
  accessors.push({ type, componentType: u8 ? 5121 : 5126, count: values.length / width, bufferView: 0, byteOffset: cursor })
  const data = u8 ? new Uint8Array(binary, cursor) : new Float32Array(binary, cursor)
  data.set(values)
  cursor += values.length * data.BYTES_PER_ELEMENT
  return index
}
const attributes = {
  POSITION: add('VEC3', [0, 0, 0, 1, 0, 0, 0, 1, 0]),
  JOINTS_0: add('VEC4', new Uint8Array(12), true),
  WEIGHTS_0: add('VEC4', [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
}
const input = add('SCALAR', [0, 2])
const inverseBindMatrices = add('MAT4', [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -1, 0, 0, 1])
const source = {
  asset: { version: '2.0' },
  buffers: [{ byteLength: binary.byteLength, uri: 'actor.bin' }],
  bufferViews: [{ buffer: 0, byteLength: binary.byteLength }],
  accessors,
  meshes: [{ primitives: [{ attributes }] }],
  nodes: [{ children: [1, 2] }, { translation: [1, 0, 0] }, { mesh: 0, skin: 0 }],
  scenes: [{ nodes: [0] }],
  skins: [{ joints: [1], inverseBindMatrices }],
  animations: [
    ['translation', 'LINEAR', add('VEC3', [1, 0, 0, 2, 1, -1])],
    ['rotation', 'LINEAR', add('VEC4', [0, 0, 0, 1, 0, 0, -0.8, -0.6])],
    ['scale', 'STEP', add('VEC3', [1, 1, 1, 1, 2, 3])],
    ['translation', 'CUBICSPLINE', add('VEC3', [0, 0, 0, 1, 0, 0, 3, 1, 0, -1, 0, 0, 2, 0, 0, 0, 0, 0])],
  ].map(([path, interpolation, output]) => ({ samplers: [{ input, output, interpolation }], channels: [{ sampler: 0, target: { node: path === 'rotation' ? 0 : 1, path } }] })),
}
const renderer = { createMesh: () => ({ position: [0, 0, 0], dispose() {} }) }
const load = (animation, count = 8) => loadGltfCrowd(renderer, source, count, { animation, resolveBuffer: () => binary })
const ts = await load()
const wasm = await load(wasmAnimation(() => instance))
assert.equal(wasm.animationBackend, 'wasm')
let error = 0
function compare(x, y) {
  error = Math.max(error, Math.abs(x - y))
  assert.ok(error < 1e-5, `${x} differs from ${y}`)
}
const groups = [ts, wasm]
const schedulers = groups.map(group => createCrowdLod(group, { medium: 6, far: 8, radius: 1 }))
for (let frame = 0; frame < 120; frame++) {
  for (const [k, group] of groups.entries()) {
    for (const [i, actor] of group.actors.entries()) {
      if (!frame) {
        actor.position[2] = -i
        actor.rotation[2] = Math.PI / 2
        actor.scale.fill(0.5)
        actor.play(i % 4, { speed: 0.8 + i * 0.1 })
        actor.seek(i * 0.21)
      }
      if (frame === 12 || frame === 24) {
        actor.play((actor.current + 1) % 4, { fade: 0.4 })
      }
      if (frame === 66) {
        actor.pause()
      }
      if (frame === 74) {
        actor.resume()
      }
    }
    group.actors[0].visible = frame < 40 || frame >= 57
    const lod = schedulers[k]
    lod.classify()
    lod.advance(1 / 30)
    lod.pack()
  }
  assert.deepEqual(schedulers[0].stats, schedulers[1].stats)
  let slot = 0
  for (const [i, actor] of ts.actors.entries()) {
    const peer = wasm.actors[i]
    compare(actor.time, peer.time)
    for (const [j, node] of actor.nodes.entries()) {
      node.worldMatrix.forEach((x, n) => compare(x, peer.nodes[j].worldMatrix[n]))
    }
    if (!actor.visible) {
      continue
    }
    const m = actor.nodes[1].worldMatrix
    for (let col = 0; col < 4; col++) {
      const p = slot * 16 + col * 4
      const value = row => m[col * 4 + row] - (col === 3 ? m[row] : 0)
      compare(output[p], -value(1) / 2)
      compare(output[p + 1], value(0) / 2)
      compare(output[p + 2], value(2) / 2 - (col === 3 ? i : 0))
      compare(output[p + 3], Number(col === 3))
    }
    slot++
  }
}
assert.equal(wasm.animationStats.calls, 121)
// 同一角色组的大量根节点超过内核拓扑容量时，仍应能播放 TS 动画。
const wide = await loadGltfCrowd(renderer, {
  ...source,
  nodes: [...source.nodes, ...Array.from({ length: 254 }, () => ({}))],
  scenes: [{ nodes: [0, ...Array.from({ length: 254 }, (_, i) => i + 3)] }],
}, 1, { animation: wasmAnimation(() => new WebAssembly.Instance(kernel)), resolveBuffer: () => binary })
assert.equal(wide.animationBackend, 'ts')
assert.match(wide.animationFallback, /capacity/)
wide.actors[0].play(0)
wide.actors[0].advance(1)
wide.pack()
assert.equal(wide.actors[0].nodes[1].worldMatrix[12], 1.5)
wide.dispose()
for (const group of groups) {
  group.dispose()
}
for (const init of [() => instance, () => Promise.reject(new Error('Unavailable'))]) {
  const fallback = await load(wasmAnimation(init))
  assert.equal(fallback.animationBackend, 'ts')
  fallback.actors[0].play(0)
  fallback.actors[0].advance(1)
  fallback.pack()
  assert.equal(fallback.actors[0].nodes[1].worldMatrix[12], 1.5)
  fallback.dispose()
}
// 复用仅限同一工厂的已归还实例；并发组不能借到仍在运行的内存。
let loads = 0
const pooled = wasmAnimation(() => {
  loads++
  return new WebAssembly.Instance(kernel)
}, true)
const small = await loadGltfCrowd(renderer, source, 8, { animation: pooled, initialCount: 1, resolveBuffer: () => binary })
const first = small.actors[0]
const buffer = first.nodes[1].worldMatrix.buffer
const lod = createCrowdLod(small, { radius: 1, medium: 6, far: 9 })
assert.equal(small.actors.length, 1)
for (const n of [8, 2, 1, 8]) {
  small.setCount(n)
  assert.equal(small.actors[0], first)
  assert.equal(lod.classify().total, n)
  for (const actor of small.actors.slice(0, n)) {
    actor.play(0)
    actor.seek(1)
  }
  assert.equal(small.pack(), n)
  assert.equal(small.animationStats.evaluated, n)
  assert.equal(small.actors[n - 1].nodes[1].worldMatrix[12], 1.5)
}
for (const n of [0, -1, 1.5, 9]) {
  assert.throws(() => small.setCount(n), /crowd size/)
}
const concurrent = await load(pooled, 1)
assert.notEqual(concurrent.actors[0].nodes[1].worldMatrix.buffer, buffer)
small.dispose()
small.dispose()
const again = await load(pooled, 2)
assert.equal(loads, 2)
assert.equal(again.actors[0].nodes[1].worldMatrix.buffer, buffer)
assert.equal(again.actors[0].nodes[1].worldMatrix[12], 1)
assert.throws(() => small.pack(), /disposed/)
assert.throws(() => first.seek(0))
assert.throws(() => small.setCount(2))
first.advance(1)
again.pack()
assert.equal(again.animationStats.evaluated, 0)
concurrent.dispose()
again.dispose()
stdout.write(`120 frames, max error ${error}\n`)
