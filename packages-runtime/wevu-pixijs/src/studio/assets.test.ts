import type { StudioMesh } from './assets'
import { expect, it } from 'vitest'
import { createStudioAssetLoader, decodeStudioTexture, encodeStudioTexture, packStudioAsset, readStudioGltfMesh, unpackStudioAsset } from './assets'

const mesh: StudioMesh = {
  positions: new Float32Array([-3, 2, 5, 0.47, 2, 7.27, 3, 2, -1, 0, 2, 8]),
  normals: new Float32Array([0, 0, -1, 0.6, -0.8, 0, -0.48, 0.64, -0.6, 0, 0.8, 0.6]),
  uvs: new Float32Array([-1, 1, 0.35, 0.16, 0.75, 2, 3, -2]),
  indices: new Uint16Array([0, 1, 2, 2, 3, 0]),
}

it('round-trips flat axes, tiled UVs, both normal hemispheres and shared triangle indices from an unaligned package', () => {
  const texture = encodeStudioTexture({ width: 8, height: 8, rgba: new Uint8Array(256).fill(255) }, 'bc1')
  const bytes = packStudioAsset({ mesh, texture })
  const raw = mesh.positions.byteLength + mesh.normals!.byteLength + mesh.uvs!.byteLength + mesh.indices.byteLength
  expect(bytes.length - texture.blocks.length).toBeLessThan(raw)
  const buffer = new Uint8Array(bytes.length + 2)
  buffer.set(bytes, 1)
  const result = unpackStudioAsset(buffer.subarray(1, -1))
  expect(result.mesh.indices).toEqual(mesh.indices)
  for (const key of ['positions', 'uvs', 'normals'] as const) {
    const actual = result.mesh[key]!
    const expected = mesh[key]!
    expect(actual.length).toBe(expected.length)
    for (let i = 0; i < expected.length; i++) {
      expect(Math.abs(actual[i] - expected[i])).toBeLessThan(0.0001)
    }
  }
  expect(result.texture).toEqual(texture)
  expect(decodeStudioTexture(result.texture!).rgba).toEqual(new Uint8Array(256).fill(255))
})

it.each([65000, 70000])('preserves wide jumps and negative deltas for vertex %i without truncation', (top) => {
  const positions = new Float32Array(3 * (top + 1))
  positions[top * 3] = 7
  const indices = new Uint32Array([0, top, 1, top, 3, top - 1])
  const bytes = packStudioAsset({ mesh: { positions, indices } })
  const result = unpackStudioAsset(bytes.buffer)
  expect([...result.mesh.indices]).toEqual([...indices])
  expect(result.mesh.positions[result.mesh.indices[1] * 3]).toBe(7)
  expect(result.mesh.uvs).toBeUndefined()
  expect(result.texture).toBeUndefined()
})

it('imports indexed glTF with strided positions and normalized UVs without expanding vertices', () => {
  const data = new ArrayBuffer(86)
  const values = new Float32Array(data, 0, 20)
  const bytes = new Uint8Array(data)
  for (let i = 0; i < 4; i++) {
    values.set(mesh.positions.subarray(i * 3, i * 3 + 3), i * 5)
    bytes.set([0, i * 85], i * 20 + 12)
  }
  bytes.set(mesh.indices, 80)
  const doc = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: data.byteLength, uri: 'vessel.bin' }],
    bufferViews: [{ buffer: 0, byteLength: 80, byteStride: 20 }, { buffer: 0, byteOffset: 80, byteLength: 6 }],
    accessors: [
      { bufferView: 0, count: 4, type: 'VEC3', componentType: 5126 },
      { bufferView: 0, count: 4, byteOffset: 12, type: 'VEC2', componentType: 5121, normalized: true },
      { bufferView: 1, count: 6, type: 'SCALAR', componentType: 5121 },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2 }] }],
  }
  const imported = readStudioGltfMesh(doc, { resolveBuffer: () => data })
  expect(imported.positions).toEqual(mesh.positions)
  expect(imported.indices).toEqual(mesh.indices)
  expect(imported.uvs).toEqual(new Float32Array([0, 0, 0, 1 / 3, 0, 2 / 3, 0, 1]))
  bytes[80] = 4
  expect(() => readStudioGltfMesh(doc, { resolveBuffer: () => data })).toThrow(/index/)
})

it('decodes BC1 three-color transparency and BC3 four-color interpolation from independent little-endian blocks', () => {
  const color = [0x1F, 0, 0, 0xF8, 0xE4, 0, 0, 0]
  const bc1 = decodeStudioTexture({ width: 4, height: 1, format: 'bc1', blocks: new Uint8Array(color) })
  expect([...bc1.rgba]).toEqual([0, 0, 255, 255, 255, 0, 0, 255, 127, 0, 127, 255, 0, 0, 0, 0])
  // 首行 Alpha 选择器依次是 0、1、6、7，跨越字节边界。
  const blocks = new Uint8Array([20, 120, 0x88, 0x0F, 0, 0, 0, 0, ...color])
  const bc3 = decodeStudioTexture({ width: 4, height: 1, format: 'bc3', blocks })
  expect([...bc3.rgba]).toEqual([0, 0, 255, 20, 255, 0, 0, 120, 85, 0, 170, 0, 170, 0, 85, 255])
})

it('compresses an odd-sized RGBA texture and preserves edge pixels and alpha gradients in both halves of a block', () => {
  const width = 15
  const height = 7
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const warm = (x + y) % 2 === 0
      rgba.set([warm ? 255 : 0, 0, warm ? 0 : 255, x * 10 + y * 15], (y * width + x) * 4)
    }
  }
  const texture = encodeStudioTexture({ width, height, rgba }, 'bc3')
  expect(texture.blocks.length).toBeLessThan(rgba.length / 3)
  const result = decodeStudioTexture(unpackStudioAsset(packStudioAsset({ mesh, texture })).texture!)
  expect(result.rgba.length).toBe(rgba.length)
  for (let i = 0; i < rgba.length; i++) {
    expect(Math.abs(result.rgba[i] - rgba[i])).toBeLessThanOrEqual(i % 4 === 3 ? 6 : 0)
  }
  expect(() => encodeStudioTexture({ width, height, rgba }, 'bc1')).toThrow(/opaque/)
  expect(() => decodeStudioTexture({ ...texture, blocks: texture.blocks.subarray(1) })).toThrow(/length/)
  expect(() => decodeStudioTexture({ ...texture, width: 1e8 })).toThrow(/dimensions/)
})

it('rejects mismatched attributes, invalid indices and corrupt package metadata or streams', () => {
  expect(() => packStudioAsset({ mesh: { ...mesh, uvs: new Float32Array(1) } })).toThrow(/count/)
  expect(() => packStudioAsset({ mesh: { ...mesh, indices: new Uint16Array([0, 1, 4]) } })).toThrow(/index/)
  expect(() => packStudioAsset({ mesh: { ...mesh, normals: new Float32Array(12) } })).toThrow(/normal/)
  expect(() => packStudioAsset({ mesh: { ...mesh, positions: new Float32Array(12).fill(Number.NaN) } })).toThrow(/finite/)
  const bytes = packStudioAsset({ mesh })
  expect(() => unpackStudioAsset(bytes.subarray(1))).toThrow(/header/)
  expect(() => unpackStudioAsset(bytes.subarray(0, -1))).toThrow(/length/)
  bytes[bytes.length - 1] = 128
  expect(() => unpackStudioAsset(bytes)).toThrow(/encoding/)
  bytes[bytes.length - 1] = 8
  expect(() => unpackStudioAsset(bytes)).toThrow(/index/)
  new DataView(bytes.buffer).setUint32(8, 0xFFFFFFFF, true)
  expect(() => unpackStudioAsset(bytes)).toThrow(/count/)
})

it('shares in-flight reads and decoded arrays, evicts failures and reloads after unload', async () => {
  const bytes = packStudioAsset({ mesh })
  let reads = 0
  const loader = createStudioAssetLoader(() => ++reads === 1 ? bytes.subarray(1) : bytes)
  await expect(loader.load('vase')).rejects.toThrow(/header/)
  const [a, b] = await Promise.all([loader.load('vase'), loader.load('vase')])
  expect(a).toBe(b)
  expect(await loader.load('vase')).toBe(a)
  expect(reads).toBe(2)
  loader.unload('vase')
  expect(await loader.load('vase')).not.toBe(a)
  expect(a.mesh.indices).toEqual(mesh.indices)
  expect(reads).toBe(3)
})

it('rejects pending consumers on eviction or disposal and isolates a late host failure from the replacement', async () => {
  const delayed = Promise.withResolvers<Uint8Array>()
  const bytes = packStudioAsset({ mesh })
  let reads = 0
  const loader = createStudioAssetLoader(() => ++reads === 1 ? delayed.promise : bytes)
  const stale = loader.load('vase')
  await Promise.resolve()
  loader.unload('vase')
  await expect(stale).rejects.toThrow(/unloaded/)
  const current = await loader.load('vase')
  delayed.reject(new Error('late failure'))
  await expect(delayed.promise).rejects.toThrow(/late failure/)
  expect(await loader.load('vase')).toBe(current)
  const pending = loader.load('other')
  loader.dispose()
  await expect(pending).rejects.toThrow(/unloaded/)
  await expect(loader.load('vase')).rejects.toThrow(/disposed/)
  expect(reads).toBe(2)
})
