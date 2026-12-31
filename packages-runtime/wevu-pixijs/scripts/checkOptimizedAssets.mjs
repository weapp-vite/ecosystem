import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { loadSpriteAtlas } from '@wevu/pixijs/2d'
import { decodeKtx2, readGltfKtx2, readMeshoptGltfMesh, withMeshoptGltf } from '@wevu/pixijs/codecs'
import { readStudioGltfMesh, unpackStudioAsset } from '@wevu/pixijs/studio'
import { createGltfCharacter3D, withSparseGltf } from '@wevu/pixijs/studio/character'
import { MeshoptDecoder } from 'meshoptimizer/decoder'
import pngjs from 'pngjs'

const entry = process.argv.includes('--source') ? new URL('./optimizeAssets.mjs', import.meta.url) : import.meta.resolve('@wevu/pixijs/optimize-assets')
const { optimizeModel, optimizeTexture, packAtlas } = await import(entry)
const dir = mkdtempSync(join(tmpdir(), 'wevu-assets-'))
const file = name => join(dir, name)
const read = name => readFileSync(file(name))
const write = (name, data) => writeFileSync(file(name), data)
const png = (width, height, pixels) => pngjs.PNG.sync.write({ width, height, data: Buffer.from(pixels) })

function cli(...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [fileURLToPath(entry), ...args], { cwd: dir, encoding: 'utf8' })
  assert.equal(status, 0, stderr)
  return JSON.parse(stdout)
}

function glb(doc, bytes) {
  const json = Buffer.from(JSON.stringify(doc))
  const size = Math.ceil(json.length / 4) * 4
  const result = Buffer.alloc(28 + size + Math.ceil(bytes.length / 4) * 4, 0x20)
  result.write('glTF')
  result.writeUInt32LE(2, 4)
  result.writeUInt32LE(result.length, 8)
  result.writeUInt32LE(size, 12)
  result.write('JSON', 16)
  json.copy(result, 20)
  result.writeUInt32LE(result.length - size - 28, 20 + size)
  result.write('BIN\0', 24 + size)
  bytes.copy(result, 28 + size)
  return result
}

async function models() {
  // 共享交错视图，非零偏移，16 位索引；同一文件两处图元都可由运行时按需读取。
  const data = Buffer.alloc(4 + 240 * 20 + 240 * 2)
  for (let i = 0; i < 240; i++) {
    const start = 4 + i * 20
    data.writeFloatLE(i % 3 === 1 ? 1 : 0, start)
    data.writeFloatLE(i % 3 === 2 ? 1 : 0, start + 4)
    data.writeFloatLE(Math.floor(i / 3) / 100, start + 8)
    data.writeFloatLE(i % 2, start + 12)
    data.writeFloatLE(0.5, start + 16)
    data.writeUInt16LE(i, 4 + 240 * 20 + i * 2)
  }
  const doc = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: data.length, uri: 'mesh%20data.bin' }],
    bufferViews: [
      { buffer: 0, byteOffset: 4, byteLength: 4800, byteStride: 20 },
      { buffer: 0, byteOffset: 4804, byteLength: 480 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, type: 'VEC3', count: 240, min: [0, 0, 0], max: [1, 1, 0.79] },
      { bufferView: 0, byteOffset: 12, componentType: 5126, type: 'VEC2', count: 240 },
      { bufferView: 1, componentType: 5123, type: 'SCALAR', count: 240 },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2 }, { attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0, name: '网格', translation: [2, 3, 4] }],
    scenes: [{ nodes: [0] }],
    images: [{ uri: 'hero.png' }, { uri: 'hero.ktx2' }],
    textures: [{ source: 1 }],
  }
  mkdirSync(file('assets'))
  write('assets/hero.png', png(1, 1, [0, 0, 255, 255]))
  optimizeTexture(file('assets/hero.png'), file('assets/hero.ktx2'))
  write('assets/mesh data.bin', data)
  write('assets/in.gltf', JSON.stringify(doc))
  const source = glb({ ...doc, buffers: [{ byteLength: data.length }] }, data)
  write('assets/in.glb', source)
  const packed = cli('model', 'assets/in.gltf', 'out.glb')
  assert.ok(packed.bytes < source.length)
  await optimizeModel(file('assets/in.glb'), file('out.gltf'))
  const text = JSON.parse(read('out.gltf'))
  assert.deepEqual(text.nodes, doc.nodes)
  assert.equal(text.images[0].uri, `data:image/png;base64,${read('assets/hero.png').toString('base64')}`)
  assert.equal(text.bufferViews[0].extensions.EXT_meshopt_compression.byteStride, 20)
  const original = Uint8Array.from(source).buffer
  for (const model of [text, Uint8Array.from(read('out.glb')).buffer]) {
    assert.deepEqual([...readGltfKtx2(model).rgba], [0, 0, 255, 255])
    for (const primitive of [0, 1]) {
      const expected = readStudioGltfMesh(original, { primitive })
      assert.deepEqual(await readMeshoptGltfMesh(model, MeshoptDecoder, { primitive }), expected)
    }
  }
  cli('model', 'assets/in.glb', 'second.wva', '--primitive', '1')
  const { mesh } = unpackStudioAsset(read('second.wva'))
  assert.equal(mesh.uvs, undefined)
  assert.equal(mesh.indices[239], 239)
  assert.ok(Math.abs(mesh.positions[5] - data.readFloatLE(32)) < 0.0001)

  const bad = file('assets/bad.gltf')
  const out = file('invalid.glb')
  write('assets/truncated.glb', source.subarray(0, source.length - 1))
  await assert.rejects(optimizeModel(file('assets/truncated.glb'), out), /header/)
  for (const uri of ['%2e%2e/out.glb', 'https://example.invalid/data.bin', 'data:application/octet-stream;base64,?']) {
    writeFileSync(bad, JSON.stringify({ ...doc, buffers: [{ byteLength: data.length, uri }] }))
    await assert.rejects(optimizeModel(bad, out), /URI/)
  }
  data.writeUInt16LE(240, 4804)
  write('assets/mesh data.bin', data)
  await assert.rejects(optimizeModel(file('assets/in.gltf'), out), /index/)
  assert.equal(existsSync(out), false)
}

async function animatedModel() {
  // 无基底的 POSITION 与有基底的形变共用稀疏索引；骨骼属性交错，时间和位移分段共享。
  const data = Buffer.alloc(212)
  data.set([1, 2], 0)
  data.writeFloatLE(1, 4)
  data.writeFloatLE(1, 20)
  for (let i = 0; i < 3; i++) {
    data[32 + i * 8] = 255
  }
  data.writeFloatLE(0.25, 52)
  data.writeFloatLE(0.5, 88)
  data.writeFloatLE(1, 104)
  data.writeFloatLE(2, 120)
  for (let i = 0; i < 4; i++) {
    data.writeFloatLE(1, 132 + i * 20)
  }
  data.set([2, 0, 1], 196)
  data.writeFloatLE(1, 204)
  data.writeFloatLE(0.75, 208)
  function sparse(count, bufferView, byteOffset = 0) {
    return { count, indices: { bufferView: 0, byteOffset, componentType: 5121 }, values: { bufferView } }
  }
  const doc = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: data.length }],
    bufferViews: [
      { buffer: 0, byteLength: 2 },
      { buffer: 0, byteOffset: 4, byteLength: 24 },
      { buffer: 0, byteOffset: 28, byteLength: 24, byteStride: 8 },
      { buffer: 0, byteOffset: 52, byteLength: 36 },
      { buffer: 0, byteOffset: 88, byteLength: 12 },
      { buffer: 0, byteOffset: 100, byteLength: 32 },
      { buffer: 0, byteOffset: 132, byteLength: 64 },
      { buffer: 0, byteOffset: 196, byteLength: 3 },
      { buffer: 0, byteOffset: 200, byteLength: 8 },
      { buffer: 0, byteOffset: 208, byteLength: 4 },
    ],
    accessors: [
      { componentType: 5126, type: 'VEC3', count: 3, min: [0, 0, 0], max: [1, 1, 0], sparse: sparse(2, 1) },
      { bufferView: 2, componentType: 5121, type: 'VEC4', count: 3 },
      { bufferView: 2, byteOffset: 4, componentType: 5121, normalized: true, type: 'VEC4', count: 3 },
      { bufferView: 3, componentType: 5126, type: 'VEC3', count: 3, min: [0, 0, 0], max: [0.5, 0, 0], sparse: sparse(1, 4, 1) },
      { bufferView: 5, componentType: 5126, type: 'SCALAR', count: 2, min: [0], max: [1] },
      { bufferView: 5, byteOffset: 8, componentType: 5126, type: 'VEC3', count: 2 },
      { bufferView: 6, componentType: 5126, type: 'MAT4', count: 1 },
      { bufferView: 7, componentType: 5121, type: 'SCALAR', count: 3 },
      { bufferView: 8, componentType: 5126, type: 'SCALAR', count: 2 },
      { componentType: 5126, type: 'SCALAR', count: 2, sparse: sparse(1, 9) },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 }, targets: [{ POSITION: 3 }], indices: 7 }] }],
    skins: [{ joints: [1], inverseBindMatrices: 6 }],
    nodes: [{ mesh: 0, skin: 0 }, {}],
    scenes: [{ nodes: [0, 1] }],
    animations: [{
      channels: [{ sampler: 0, target: { node: 1, path: 'translation' } }, { sampler: 1, target: { node: 0, path: 'weights' } }],
      samplers: [{ input: 4, output: 5 }, { input: 4, output: 9 }],
    }],
  }
  const source = glb(doc, data)
  write('rig.glb', source)
  await optimizeModel(file('rig.glb'), file('rig.gltf'))
  const result = JSON.parse(read('rig.gltf'))
  const encoded = Buffer.from(result.buffers[0].uri.split(',')[1], 'base64')
  for (const key of ['accessors', 'meshes', 'animations', 'skins']) {
    assert.deepEqual(result[key], doc[key])
  }
  await MeshoptDecoder.ready
  for (const [i, view] of doc.bufferViews.entries()) {
    const start = view.byteOffset ?? 0
    const expected = data.subarray(start, start + view.byteLength)
    const output = result.bufferViews[i]
    const ext = output.extensions?.EXT_meshopt_compression
    if (i === 8) {
      assert.equal(ext, undefined)
      assert.deepEqual(encoded.subarray(output.byteOffset, output.byteOffset + output.byteLength), expected)
      continue
    }
    assert.ok(ext, `Missing compression for view ${i}`)
    const decoded = Buffer.alloc(output.byteLength)
    MeshoptDecoder.decodeGltfBuffer(decoded, ext.count, ext.byteStride, encoded.subarray(ext.byteOffset, ext.byteOffset + ext.byteLength), ext.mode)
    assert.deepEqual(decoded.subarray(0, expected.length), expected)
  }
  const expected = readStudioGltfMesh(withSparseGltf(Uint8Array.from(source).buffer))
  assert.deepEqual(await readMeshoptGltfMesh(withSparseGltf(result), MeshoptDecoder), expected)
  // 同一动画的压缩视图和稀疏访问器可以任意顺序组合，且保留两种入口之间的节点编号。
  for (const asset of [withSparseGltf(await withMeshoptGltf(result, MeshoptDecoder)), await withMeshoptGltf(withSparseGltf(result), MeshoptDecoder)]) {
    const actor = createGltfCharacter3D(asset, { root: 1 })
    const morph = actor.bindMorph(0)
    const layer = { clip: 0, time: 0.5 }
    actor.sample([layer])
    assert.deepEqual(actor.rootMotion(layer).translation, [1, 0, 0])
    assert.deepEqual([...morph().positions], [0.09375, 0, 0, 1, 0, 0, 0.1875, 1, 0])
    actor.sample([{ clip: 0, time: 1 }])
    assert.deepEqual(morph().positions, expected.positions)
  }
  await optimizeModel(file('rig.glb'), file('rig.wva'))
  assert.deepEqual(unpackStudioAsset(read('rig.wva')).mesh.positions, expected.positions)
  await assert.rejects(optimizeModel(file('rig.gltf'), file('repacked.glb')), /uncompressed/)
  doc.bufferViews[9].byteLength = 3
  write('short-frame.glb', glb(doc, data))
  await assert.rejects(optimizeModel(file('short-frame.glb'), file('short.gltf')), /accessor range/)
}

function textures() {
  // 奇数宽、一个完全透明的绿色像素：末级应保留两端红蓝色，且没有绿色渗入。
  write('alpha.png', png(3, 1, [255, 0, 0, 255, 0, 255, 0, 0, 0, 0, 255, 255]))
  cli('texture', 'alpha.png', 'alpha.ktx2')
  const image = decodeKtx2(read('alpha.ktx2'), { level: 1 })
  assert.equal(image.format, 'bc3')
  assert.equal(image.levelCount, 2)
  assert.equal(image.srgb, true)
  assert.ok(Math.abs(image.rgba[0] - 188) < 5 && image.rgba[1] === 0 && Math.abs(image.rgba[2] - 188) < 5)
  assert.equal(image.rgba[3], 170)
  optimizeTexture(file('alpha.png'), file('linear.ktx2'), { format: 'rgba8', linear: true })
  const linear = decodeKtx2(read('linear.ktx2'), { level: 1 })
  assert.equal(linear.srgb, false)
  assert.deepEqual([...linear.rgba], [128, 0, 128, 170])
  write('opaque.png', png(2, 2, [255, 255, 0, 255, 0, 255, 255, 255, 255, 0, 255, 255, 0, 0, 0, 255]))
  optimizeTexture(file('opaque.png'), file('opaque.ktx2'))
  assert.equal(decodeKtx2(read('opaque.ktx2')).format, 'bc1')
  const failure = spawnSync(process.execPath, [fileURLToPath(entry), 'texture', 'alpha.png', 'bad.ktx2', '--format', 'bc1'], { cwd: dir, encoding: 'utf8' })
  assert.equal(failure.status, 1)
  assert.match(failure.stderr, /opaque/)
  assert.equal(existsSync(file('bad.ktx2')), false)
  const truncated = read('opaque.png').subarray(0, -12)
  write('truncated.png', truncated)
  assert.throws(() => optimizeTexture(file('truncated.png'), file('bad.ktx2')), /Truncated/)
  assert.equal(existsSync(file('bad.ktx2')), false)
}

async function atlas() {
  cli('atlas', 'assets/sheet.json', 'alpha.png', 'opaque.png', '--size', '8')
  const sheet = await loadSpriteAtlas('assets/sheet.json', {
    loadJson: name => JSON.parse(read(name)),
    loadImage: name => pngjs.PNG.sync.read(read(name)),
  })
  for (const name of ['alpha.png', 'opaque.png']) {
    const sprite = pngjs.PNG.sync.read(read(name))
    const frame = sheet.frame(name)
    assert.equal(frame.width, sprite.width)
    assert.equal(frame.height, sprite.height)
    for (let y = -1; y <= frame.height; y++) {
      for (let x = -1; x <= frame.width; x++) {
        const sx = Math.max(0, Math.min(frame.width - 1, x))
        const sy = Math.max(0, Math.min(frame.height - 1, y))
        const src = sprite.data.readUInt32LE(4 * (sy * frame.width + sx))
        const dst = sheet.image.data.readUInt32LE(4 * ((frame.y + y) * sheet.image.width + frame.x + x))
        assert.equal(dst, src)
      }
    }
  }
  const output = file('taken.json')
  write('taken.json', 'existing data')
  assert.throws(() => packAtlas([file('alpha.png')], output), { code: 'EEXIST' })
  assert.equal(read('taken.json').toString(), 'existing data')
  assert.equal(existsSync(file('taken.png')), false)
  assert.throws(() => packAtlas([file('alpha.png'), file('alpha.png')], output), /Duplicate/)
  assert.throws(() => packAtlas([file('alpha.png')], output, { size: 3 }), /exceeds/)
}

try {
  await models()
  await animatedModel()
  textures()
  await atlas()
  console.log('Asset CLI/API: Meshopt glTF/GLB, WVA, KTX2 mips, PNG atlas, invalid inputs and write rollback passed')
}
finally {
  rmSync(dir, { recursive: true, force: true })
}
