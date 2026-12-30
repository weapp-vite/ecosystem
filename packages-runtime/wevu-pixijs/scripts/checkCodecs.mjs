import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { decodeDracoMesh, decodeKtx2, encodeDracoMesh, readGltfKtx2 } from '@wevu/pixijs/codecs'
import { loadBasisTranscoder, loadDracoDecoder, loadMeshoptDecoder } from '@wevu/pixijs/decoders'
import draco3d from 'draco3d'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'

const read = name => readFile(new URL(name, import.meta.url))
const offline = new Error('offline')
for (const load of [loadBasisTranscoder, loadDracoDecoder, loadMeshoptDecoder]) {
  await assert.rejects(load(async () => {
    throw offline
  }), e => e === offline)
}
const init = name => async imports => WebAssembly.instantiate(await read(`../dist/${name}.wasm`), imports)
const ready = loadBasisTranscoder(init('basis'))
const [basis, parallel, draco, encoder] = await Promise.all([
  ready,
  loadBasisTranscoder(init('basis')),
  loadDracoDecoder(async imports => (await init('draco')(imports)).instance),
  draco3d.createEncoderModule(),
])
assert.equal(parallel, basis)
const mesh = { positions: new Float32Array([0, 0, 1, 0, 2, 0, 3, 0, 0]), indices: new Uint16Array([0, 1, 2]) }
const encoded = encodeDracoMesh(mesh, encoder)
const decoded = decodeDracoMesh(encoded.bytes, draco, encoded.attributes)
assert.deepEqual(decoded.positions, mesh.positions)
assert.deepEqual(decoded.indices, mesh.indices)
for (const mode of ['etc1s', 'uastc', 'uastc-zstd']) {
  const bytes = await read(`../test/fixtures/studio-ktx2/${mode}.ktx2`)
  const texture = decodeKtx2(bytes, { basis })
  assert.equal(texture.srgb, mode !== 'uastc-zstd')
  assert.equal(texture.levelCount, 4)
  assert.ok(texture.rgba[0] >= 250 && texture.rgba[2] <= 5 && texture.rgba[3] === 255)
  assert.ok(texture.rgba[28] <= 5 && texture.rgba[30] >= 250 && texture.rgba[31] === 85)
  const mip = readGltfKtx2({
    asset: { version: '2.0' },
    images: [{ uri: `data:image/ktx2;base64,${bytes.toString('base64')}` }],
    textures: [{ extensions: { KHR_texture_basisu: { source: 0 } } }],
  }, { basis, level: 3 })
  const expected = texture.srgb ? 188 : 128
  assert.equal(mip.width, 1)
  assert.equal(mip.height, 1)
  assert.ok(Math.abs(mip.rgba[0] - expected) <= 2 && Math.abs(mip.rgba[2] - expected) <= 2 && mip.rgba[3] === 170)
}
// 用包内非 SIMD 实例解码非四倍数数量，含输出子视图、失败回收和扩容后的新堆。
const decoder = await loadMeshoptDecoder(init('meshopt'))
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready])
const tri = new Uint16Array([0, 1, 2])
const vectors = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0])
for (const [mode, filter, source, stride] of [
  ['ATTRIBUTES', 'NONE', new Uint8Array(mesh.positions.buffer), 12],
  ['ATTRIBUTES', 'OCTAHEDRAL', MeshoptEncoder.encodeFilterOct(vectors, 3, 4, 8), 4],
  ['ATTRIBUTES', 'QUATERNION', MeshoptEncoder.encodeFilterQuat(vectors, 3, 8, 12), 8],
  ['ATTRIBUTES', 'EXPONENTIAL', MeshoptEncoder.encodeFilterExp(vectors, 3, 16, 16), 16],
  ['ATTRIBUTES', 'COLOR', MeshoptEncoder.encodeFilterColor(vectors.map(Math.abs), 3, 4, 8), 4],
  ['TRIANGLES', 'NONE', new Uint8Array(tri.buffer), 2],
  ['INDICES', 'NONE', new Uint8Array(tri.buffer), 2],
  ['ATTRIBUTES', 'NONE', Uint8Array.from({ length: 1024 * 512 }, (_, i) => i & 255), 16],
]) {
  const count = source.length / stride
  const data = MeshoptEncoder.encodeGltfBuffer(source, count, stride, mode)
  const out = new Uint8Array(source.length + 2).fill(73)
  const target = out.subarray(1, -1)
  assert.throws(() => decoder.decodeGltfBuffer(target, count, stride, data.subarray(0, 1), mode, filter), /Malformed/)
  assert.equal(out[1], 73)
  decoder.decodeGltfBuffer(target, count, stride, data, mode, filter)
  const reference = new Uint8Array(source.length)
  MeshoptDecoder.decodeGltfBuffer(reference, count, stride, data, mode, filter)
  assert.deepEqual(target, reference)
  assert.equal(out[0], 73)
  assert.equal(out.at(-1), 73)
}
assert.throws(() => decoder.decodeGltfBuffer(new Uint8Array(4), 3, 4, new Uint8Array(8), 'ATTRIBUTES'), /buffer size/)
assert.throws(() => decoder.decodeGltfBuffer(new Uint8Array(4), 1, 4, new Uint8Array(8), 'ATTRIBUTES', 'QUATERNION'), /filter/)
console.log('Meshopt streams + filters, Draco, Basis ETC1S/UASTC + Zstd, glTF images, mip and load rejection: passed')
