import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'
import { expect, it } from 'vitest'
import { readGltfKtx2, readMeshoptGltfMesh } from './compressedGltf'
import { encodeKtx2 } from './ktx2'

it('decodes attribute and triangle streams alongside uncompressed views and preserves the input', async () => {
  await MeshoptEncoder.ready
  const pos = new Float32Array([0, 0, 1, 1, 1, 0, 0, 1, 2])
  const tri = new Uint16Array([0, 1, 2])
  const uv = new Float32Array([0, 0, 1, 1, 0, 1])
  const a = MeshoptEncoder.encodeGltfBuffer(new Uint8Array(pos.buffer), 3, 12, 'ATTRIBUTES')
  const b = MeshoptEncoder.encodeGltfBuffer(new Uint8Array(tri.buffer), 3, 2, 'TRIANGLES')
  const data = new Uint8Array(uv.byteLength + a.length + b.length)
  data.set(new Uint8Array(uv.buffer))
  data.set(a, uv.byteLength)
  data.set(b, uv.byteLength + a.length)
  const spec = { resolveBuffer: () => data.buffer }
  for (const ext of ['EXT_meshopt_compression', 'KHR_meshopt_compression']) {
    const vertex = { buffer: 0, byteOffset: uv.byteLength, byteLength: a.length, byteStride: 12, mode: 'ATTRIBUTES', count: 3 }
    const index = { buffer: 0, byteOffset: uv.byteLength + a.length, byteLength: b.length, byteStride: 2, mode: 'TRIANGLES', count: 3 }
    const doc = {
      asset: { version: '2.0' },
      extensionsRequired: [ext],
      buffers: [{ byteLength: data.length, uri: 'geometry.bin' }, { byteLength: 42 }],
      bufferViews: [
        { buffer: 1, byteLength: 36, byteStride: 12, extensions: { [ext]: vertex } },
        { buffer: 1, byteLength: 6, byteOffset: 36, extensions: { [ext]: index } },
        { buffer: 0, byteLength: uv.byteLength },
      ],
      accessors: [
        { bufferView: 0, type: 'VEC3', count: 3, componentType: 5126 },
        { bufferView: 1, type: 'SCALAR', count: 3, componentType: 5123 },
        { bufferView: 2, type: 'VEC2', count: 3, componentType: 5126 },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 2 }, indices: 1 }] }],
    }
    const result = await readMeshoptGltfMesh(doc, MeshoptDecoder, spec)
    expect(result.positions).toEqual(pos)
    expect(result.indices).toEqual(tri)
    expect(result.uvs).toEqual(uv)
    expect(doc.bufferViews[0]!.buffer).toBe(1)
    vertex.count++
    await expect(readMeshoptGltfMesh(doc, MeshoptDecoder, spec)).rejects.toThrow(/meshopt size/)
    vertex.count--
    index.byteOffset++
    await expect(readMeshoptGltfMesh(doc, MeshoptDecoder, spec)).rejects.toThrow(/range/)
  }
})

it('handles KHR_texture_basisu indirection and exact embedded image ranges without network access', () => {
  const rgba = new Uint8Array([24, 190, 200, 103])
  const image = encodeKtx2({ width: 1, height: 1, rgba })
  const data = new Uint8Array(8 + image.length)
  data.set(image, 4)
  const gltf = {
    asset: { version: '2.0' },
    textures: [{ source: 0, extensions: { KHR_texture_basisu: { source: 1 } } }, { source: 2 }],
    images: [{ uri: 'fallback.png' }, { bufferView: 0, mimeType: 'image/ktx2' }, { uri: 'map.ktx2' }],
    bufferViews: [{ buffer: 0, byteOffset: 4, byteLength: image.length }],
    buffers: [{ byteLength: data.length, uri: 'image.bin' }],
  }
  expect(readGltfKtx2(gltf, { resolveBuffer: () => data.buffer }).rgba).toEqual(rgba)
  expect(readGltfKtx2(gltf, { texture: 1, resolveImage: () => image }).rgba).toEqual(rgba)
  expect(() => readGltfKtx2(gltf, { texture: 1 })).toThrow(/external/)
  expect(() => readGltfKtx2(gltf, { texture: -1 })).toThrow(/index/)
})
