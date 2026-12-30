import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'
import { expect, it } from 'vitest'
import { createGltfCharacter3D, withSparseGltf } from './character'
import { readMeshoptGltfMesh } from './compressedGltf'

it('samples sparse times, TRS and weight curves and applies a sparse morph only to its selected vertex', () => {
  const data = new ArrayBuffer(72)
  new Float32Array(data, 0, 9).set([0, 0, 0, 1, 0, 0, 0, 1, 0])
  new Uint8Array(data, 36, 2).set([1, 2])
  new Float32Array(data, 40).set([2, 4, 6, 2, 1, 4, 0, 0])
  function sparse(type: string, count: number, indexOffset: number, byteOffset: number) {
    return {
      count,
      type,
      componentType: 5126,
      sparse: { count: 1, indices: { bufferView: 1, byteOffset: indexOffset, componentType: 5121 }, values: { bufferView: 2, byteOffset } },
    }
  }
  const doc = {
    asset: { version: '2.0' },
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, targets: [{ POSITION: 1 }] }] }],
    animations: [{
      samplers: [{ input: 2, output: 3 }, { input: 2, output: 4 }],
      channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }, { sampler: 1, target: { node: 0, path: 'translation' } }],
    }],
    buffers: [{ byteLength: data.byteLength, uri: 'actor.bin' }],
    bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 2 }, { buffer: 0, byteOffset: 40, byteLength: 32 }],
    accessors: [
      { count: 3, type: 'VEC3', componentType: 5126, bufferView: 0 },
      sparse('VEC3', 3, 1, 0),
      sparse('SCALAR', 2, 0, 12),
      sparse('SCALAR', 2, 0, 16),
      sparse('VEC3', 2, 0, 20),
    ],
  }
  const rig = createGltfCharacter3D(withSparseGltf(JSON.stringify(doc)), { resolveBuffer: () => data })
  const morph = rig.bindMorph(0)
  expect(rig.clips[0]!.duration).toBe(2)
  const pose = rig.sample([{ clip: 0, time: 1 }])[0]!
  expect(pose.translation).toEqual([2, 0, 0])
  expect(pose.weights).toEqual([0.5])
  expect([...morph().positions]).toEqual([0, 0, 0, 1, 0, 0, 1, 3, 3])
  rig.sample([{ clip: 0, time: 0 }])
  expect([...morph().positions]).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0])
})

it('combines decoded Meshopt base, sparse indices and replacement views before indexing the mesh', async () => {
  await MeshoptEncoder.ready
  const ext = 'EXT_meshopt_compression'
  const buffers: { uri: string, byteLength: number }[] = []
  const streams = new Map<string, ArrayBuffer>()
  function encode(data: Float32Array | Uint32Array, byteOffset: number, byteStride: number, mode: 'ATTRIBUTES' | 'INDICES') {
    const count = data.byteLength / byteStride
    const encoded = MeshoptEncoder.encodeGltfBuffer(new Uint8Array(data.buffer), count, byteStride, mode)
    const buffer = buffers.length
    const uri = `${buffer}.bin`
    streams.set(uri, encoded.slice().buffer)
    buffers.push({ uri, byteLength: encoded.byteLength })
    return {
      buffer: 4,
      byteOffset,
      byteLength: data.byteLength,
      extensions: { [ext]: { buffer, byteLength: encoded.byteLength, byteStride, mode, count } },
    }
  }
  const bufferViews = [
    encode(new Float32Array([-1, 0, 0, 1, 0, 0, 0, 1, 0]), 0, 12, 'ATTRIBUTES'),
    encode(new Uint32Array([1, 2]), 36, 4, 'INDICES'),
    encode(new Float32Array([3, 4, 5, 6, 7, 8]), 44, 12, 'ATTRIBUTES'),
    encode(new Uint32Array([2, 1]), 68, 4, 'INDICES'),
  ]
  const indices = { bufferView: 1, componentType: 5125 }
  const doc = {
    asset: { version: '2.0' },
    extensionsRequired: [ext],
    buffers: [...buffers, { byteLength: 76 }],
    bufferViews,
    accessors: [
      { bufferView: 0, type: 'VEC3', count: 3, componentType: 5126, sparse: { count: 2, indices, values: { bufferView: 2 } } },
      { type: 'SCALAR', count: 3, componentType: 5125, sparse: { count: 2, indices, values: { bufferView: 3 } } },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  }
  const mesh = await readMeshoptGltfMesh(withSparseGltf(doc), MeshoptDecoder, { resolveBuffer: uri => streams.get(uri)! })
  expect([...mesh.positions]).toEqual([-1, 0, 0, 3, 4, 5, 6, 7, 8])
  expect([...mesh.indices]).toEqual([0, 2, 1])
})
