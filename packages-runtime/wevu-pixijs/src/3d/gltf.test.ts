import { expect, it } from 'vitest'
import { withSparseGltf } from '../studio/character'
import { loadGltfMesh } from './gltf'

function triangle() {
  const data = new ArrayBuffer(52)
  new Float32Array(data, 0, 12).set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0])
  new Uint8Array(data, 48).set([2, 0, 1])
  const doc = {
    asset: { version: '2.0' },
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: 51 }],
    bufferViews: [{ buffer: 0, byteLength: 48, byteStride: 16 }, { buffer: 0, byteOffset: 48, byteLength: 3 }],
    accessors: [{ bufferView: 0, count: 3, componentType: 5126, type: 'VEC3' }, { bufferView: 1, count: 3, componentType: 5121, type: 'SCALAR' }],
  }
  return { doc, data }
}

function encodeGlb(doc: object, data: ArrayBuffer) {
  const text = JSON.stringify(doc)
  const length = Math.ceil(text.length / 4) * 4
  const glb = new ArrayBuffer(28 + length + data.byteLength)
  new Uint32Array(glb, 0, 5).set([0x46546C67, 2, glb.byteLength, length, 0x4E4F534A])
  new Uint8Array(glb, 20, length).set(Array.from(text.padEnd(length), c => c.charCodeAt(0)))
  new Uint32Array(glb, 20 + length, 2).set([data.byteLength, 0x004E4942])
  new Uint8Array(glb, 28 + length).set(new Uint8Array(data))
  return glb
}

it('reads interleaved GLB vertices in index order without including BIN padding', () => {
  const { doc, data } = triangle()
  const glb = encodeGlb(doc, data)
  expect([...loadGltfMesh(glb, { tint: [1, 0, 0] }).vertices]).toEqual([0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0])
  expect(() => loadGltfMesh(glb.slice(0, -1))).toThrow(/header/)
})

it('isolates external buffer views and rejects invalid vertex references', () => {
  const { doc, data } = triangle()
  const src = { ...doc, buffers: [{ byteLength: 51, uri: 'mesh.bin' }] }
  const read = () => loadGltfMesh(JSON.stringify(src), { resolveBuffer: () => data })
  expect(read().vertices[2]).toBe(1)
  new Uint8Array(data)[48] = 3
  expect(read).toThrow(/index/)
  src.bufferViews[0]!.byteLength = 43
  expect(read).toThrow(/range/)
})

function sparseTriangle() {
  const base = triangle()
  const data = new ArrayBuffer(96)
  new Uint8Array(data).set(new Uint8Array(base.data))
  new Uint16Array(data, 54, 2).set([0, 2])
  new Float32Array(data, 64, 6).set([-1, -2, -3, 2, 3, 4])
  new Uint8Array(data, 90, 4).set([255, 128, 0, 255])
  const indices = { bufferView: 2, byteOffset: 2, componentType: 5123 }
  const values = { bufferView: 3, byteOffset: 4 }
  const sparse = { count: 2, indices, values }
  const doc = {
    ...base.doc,
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 2 }, indices: 1 }] }],
    buffers: [{ byteLength: 94 }],
    bufferViews: [
      ...base.doc.bufferViews,
      { buffer: 0, byteOffset: 52, byteLength: 6 },
      { buffer: 0, byteOffset: 60, byteLength: 28 },
      { buffer: 0, byteOffset: 88, byteLength: 6 },
    ],
    accessors: [
      { ...base.doc.accessors[0]!, sparse },
      base.doc.accessors[1]!,
      { count: 3, type: 'VEC2', componentType: 5121, normalized: true, sparse: { count: 2, indices, values: { bufferView: 4, byteOffset: 2 } } },
    ],
  }
  return { doc, data, sparse, read: () => loadGltfMesh(withSparseGltf(encodeGlb(doc, data))) }
}

it('patches interleaved GLB positions and normalized UVs in random index order without mutating the base', () => {
  const { doc, data } = sparseTriangle()
  const glb = encodeGlb(doc, data)
  const original = glb.slice(0)
  const mesh = loadGltfMesh(withSparseGltf(glb))
  expect([...mesh.vertices]).toEqual([2, 3, 4, 1, 1, 1, -1, -2, -3, 1, 1, 1, 0, 1, 0, 1, 1, 1])
  expect(mesh.uvs).toEqual(new Float32Array([0, 1, 1, 128 / 255, 0, 0]))
  expect(new Uint8Array(glb)).toEqual(new Uint8Array(original))
  expect(() => loadGltfMesh(glb)).toThrow(/sparse/)
})

it.each([[1, 1], [2, 0], [0, 3]])('rejects sparse indices [%i, %i] before reading a triangle', (first, second) => {
  const { data, read } = sparseTriangle()
  new Uint16Array(data, 54, 2).set([first, second])
  expect(read).toThrow(/sparse index/)
})

it('requires packed, component-aligned sparse ranges within each declared view', () => {
  const { doc, sparse, read } = sparseTriangle()
  const indices = doc.bufferViews[2]!
  const values = doc.bufferViews[3]!
  indices.byteLength--
  expect(read).toThrow(/range/)
  indices.byteLength++
  values.byteLength--
  expect(read).toThrow(/range/)
  values.byteLength++
  sparse.indices.byteOffset--
  expect(read).toThrow(/range/)
  sparse.indices.byteOffset++
  values.byteOffset = 58
  expect(read).toThrow(/range/)
  values.byteOffset = 60
  sparse.values.byteOffset = 2
  expect(read).toThrow(/range/)
  sparse.values.byteOffset = 4
  Object.assign(values, { byteStride: 12 })
  expect(read).toThrow(/sparse bufferView/)
})

it('rejects invalid counts, signed indices and offsets without a base bufferView', () => {
  const { doc, sparse, read } = sparseTriangle()
  for (const count of [0, 1.5, 4]) {
    sparse.count = count
    expect(read).toThrow(/sparse count/)
  }
  sparse.count = 2
  sparse.indices.componentType = 5122
  expect(read).toThrow(/component type/)
  sparse.indices.componentType = 5123
  Object.assign(doc.accessors[2]!, { byteOffset: 2 })
  expect(read).toThrow(/sparse base offset/)
})
