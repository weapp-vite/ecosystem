import type { Mesh3D } from '../3d/types'
import type { StudioMesh } from './assets/mesh'
import type { DracoDecoderModule, DracoEncodeOptions, DracoEncoderModule } from './draco'
import { beforeAll, expect, it, vi } from 'vitest'
import { loadGltfMesh } from '../3d/gltf'
import { loadGltfAnimation } from '../3d/gltfAnimation'
import { loadGltfCrowd } from '../3d/gltfCrowd'
import { crowdBlend } from '../3d/gltfCrowdBlend'
import { loadGltfScene } from '../3d/gltfScene'
import { readStudioGltfMesh } from './assets/mesh'
import { withSparseGltf } from './character'
import { withDracoGltf } from './compressedGltf'
import { decodeDracoMesh, encodeDracoMesh, readDracoGltfMesh } from './draco'
import { withDracoResources } from './draco/module'

let encoder: DracoEncoderModule
let decoder: DracoDecoderModule

beforeAll(async () => {
  // draco3d 未附带类型声明，仅在测试中加载其真实的 Node/Wasm 入口。
  const name = 'draco3d'
  const { default: draco } = await import(name)
  encoder = await draco.createEncoderModule({})
  decoder = await draco.createDecoderModule({})
})

const mesh: StudioMesh = {
  positions: new Float32Array([-1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0]),
  uvs: new Float32Array([0, -0.25, 1, 0, 0, 1, 1, 1.25]),
  indices: new Uint16Array([0, 1, 2, 2, 1, 3]),
}

const extension = 'KHR_draco_mesh_compression'

function fixture(source = mesh, options?: DracoEncodeOptions) {
  const { bytes, attributes } = encodeDracoMesh(source, encoder, options)
  const count = source.positions.length / 3
  const data = new Uint8Array(bytes.length + 4)
  data.set(bytes, 4)
  const compression = { bufferView: 0, attributes }
  const part = { attributes: { POSITION: 1, NORMAL: 2, TEXCOORD_0: 3 }, indices: 0, extensions: { [extension]: compression } }
  const doc = {
    asset: { version: '2.0' },
    extensionsRequired: [extension, 'KHR_texture_basisu'],
    extensionsUsed: [extension, 'KHR_texture_basisu'],
    meshes: [{ primitives: [part] }],
    buffers: [{ byteLength: data.length }],
    bufferViews: [{ buffer: 0, byteOffset: 4, byteLength: bytes.length }],
    accessors: [
      { count: source.indices.length, componentType: 5123, type: 'SCALAR' },
      { count, componentType: 5126, type: 'VEC3' },
      { count, componentType: 5126, type: 'VEC3' },
      { count, componentType: 5126, type: 'VEC2' },
    ],
  }
  return { doc, data, compression }
}

function glb(doc: object, data: Uint8Array) {
  const json = JSON.stringify(doc)
  const size = Math.ceil(json.length / 4) * 4
  const binary = Math.ceil(data.length / 4) * 4
  const out = new ArrayBuffer(28 + size + binary)
  new Uint32Array(out, 0, 5).set([0x46546C67, 2, out.byteLength, size, 0x4E4F534A])
  new Uint8Array(out, 20, size).set(Array.from(json.padEnd(size), c => c.charCodeAt(0)))
  new Uint32Array(out, 20 + size, 2).set([binary, 0x004E4942])
  new Uint8Array(out, 28 + size).set(data)
  return out
}

it('round-trips shared indices, normals and unbounded UVs through the Google Draco modules', () => {
  const { bytes, attributes } = encodeDracoMesh(mesh, encoder)
  const decoded = decodeDracoMesh(bytes, decoder)
  const partial = encodeDracoMesh({ positions: mesh.positions, indices: new Uint32Array(mesh.indices) }, encoder)
  expect(decodeDracoMesh(partial.bytes, decoder)).toEqual({ positions: mesh.positions, indices: mesh.indices })
  expect(decodeDracoMesh(bytes, decoder, attributes)).toEqual(mesh)
  expect(decoded).toEqual(mesh)
})

it('keeps the last valid 16-bit vertex reference at exactly 65536 points', () => {
  const positions = new Float32Array(65536 * 3)
  positions[3] = 1
  positions[65535 * 3 + 1] = 1
  const indices = new Uint16Array([0, 1, 65535])
  const { bytes, attributes } = encodeDracoMesh({ positions, indices }, encoder, { positionBits: 8 })
  const decoded = decodeDracoMesh(bytes, decoder)
  expect(decoded.indices).toEqual(indices)
  expect(decoded.positions[65535 * 3 + 1]).toBe(1)
  // glTF 保留各索引类型的最大值，原始 Draco 可用的 65535 必须声明为 UNSIGNED_INT。
  const index = { type: 'SCALAR', count: 3, componentType: 5123 }
  const source = {
    asset: { version: '2.0' },
    meshes: [{ primitives: [{ attributes: { POSITION: 1 }, indices: 0, extensions: { [extension]: { bufferView: 0, attributes } } }] }],
    accessors: [index, { type: 'VEC3', count: 65536, componentType: 5126 }],
    buffers: [{ byteLength: bytes.length }],
    bufferViews: [{ buffer: 0, byteLength: bytes.length }],
  }
  const read = () => loadGltfMesh(withDracoGltf(glb(source, bytes), decoder))
  expect(read).toThrow(/index/)
  index.componentType = 5125
  expect(read().vertices[13]).toBe(1)
})

it('reduces the payload with opt-in quantization and preserves glTF metadata within the error bounds', () => {
  const positions = new Float32Array(32 * 3)
  const normals = new Float32Array(32 * 3)
  const uvs = new Float32Array(32 * 2)
  const indices = new Uint16Array(30 * 3)
  for (let i = 0; i < 32; i++) {
    positions.set([i / 31, i % 2, 0], i * 3)
    normals.set([0.36, 0.48, 0.8], i * 3)
    uvs.set([i / 31, i % 2], i * 2)
    if (i < 30) {
      indices.set([i, i + 1, i + 2], i * 3)
    }
  }
  const source = { positions, normals, uvs, indices }
  const original = encodeDracoMesh(source, encoder)
  const { doc, data, compression } = fixture(source, { positionBits: 12, normalBits: 10, uvBits: 8 })
  expect(doc.bufferViews[0].byteLength).toBeLessThan(original.bytes.length)
  expect(compression.attributes).toEqual(original.attributes)
  const decoded = readDracoGltfMesh(glb(doc, data), decoder)
  expect(decoded.indices).toEqual(indices)
  function checkError(actual: Float32Array, expected: Float32Array, limit: number) {
    const error = Math.max(...expected.map((n, i) => Math.abs(n - actual[i])))
    expect(error).toBeGreaterThan(0)
    expect(error).toBeLessThan(limit)
  }
  checkError(decoded.positions, positions, 0.5 / 4095)
  checkError(decoded.normals!, normals, 0.005)
  checkError(decoded.uvs!, uvs, 0.5 / 255)
})

it('rejects invalid bit counts for each transform', () => {
  for (const options of [{ positionBits: 31 }, { uvBits: 2.5 }, { normalBits: 1 }]) {
    expect(() => encodeDracoMesh(mesh, encoder, options)).toThrow(/quantization/)
  }
})

it('uses unique attribute IDs rather than accessor ordinals or inferred semantics inside GLB', () => {
  const { doc, data, compression } = fixture()
  const { POSITION, NORMAL } = compression.attributes
  compression.attributes.POSITION = NORMAL
  compression.attributes.NORMAL = POSITION
  const src = glb(doc, data)
  expect(readDracoGltfMesh(src, decoder)).toEqual({ ...mesh, positions: mesh.normals, normals: mesh.positions })
  expect(() => readStudioGltfMesh(src)).toThrow(/asset/)
})

function skinFixture(normalized: boolean) {
  return withDracoResources(encoder, (own) => {
    const target = own(new encoder.Mesh())
    const builder = own(new encoder.MeshBuilder()) as InstanceType<DracoEncoderModule['MeshBuilder']> & {
      AddUInt16Attribute: (mesh: object, type: number, count: number, size: number, values: Uint16Array) => number
      AddUInt8Attribute: (mesh: object, type: number, count: number, size: number, values: Uint8Array) => number
      SetNormalizedFlagForAttribute: (mesh: object, id: number, value: boolean) => boolean
    }
    const generic = (encoder as DracoEncoderModule & { GENERIC: number }).GENERIC
    builder.AddFacesToMesh(target, 2, mesh.indices)
    const uv = new Uint16Array([0, 1234, 65535, 0, 0, 65535, 65535, 65535])
    const TEXCOORD_0 = builder.AddUInt16Attribute(target, encoder.TEX_COORD, 4, 2, uv)
    builder.SetNormalizedFlagForAttribute(target, TEXCOORD_0, normalized)
    const POSITION = builder.AddFloatAttributeToMesh(target, encoder.POSITION, 4, 3, mesh.positions)
    const JOINTS_0 = builder.AddUInt8Attribute(target, generic, 4, 4, new Uint8Array([1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0]))
    const JOINTS_1 = builder.AddUInt16Attribute(target, generic, 4, 4, new Uint16Array([0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 0, 5, 0, 0, 0, 6]))
    const WEIGHTS_0 = builder.AddUInt8Attribute(target, generic, 4, 4, new Uint8Array([255, 0, 0, 0, 85, 0, 0, 0, 170, 0, 0, 0, 0, 0, 0, 0]))
    const WEIGHTS_1 = builder.AddUInt16Attribute(target, generic, 4, 4, new Uint16Array([0, 0, 0, 0, 0, 0, 0, 43690, 0, 0, 0, 21845, 0, 0, 0, 65535]))
    builder.SetNormalizedFlagForAttribute(target, WEIGHTS_1, normalized)
    const codec = own(new encoder.ExpertEncoder(target))
    const data = own(new encoder.DracoInt8Array())
    codec.SetEncodingMethod(encoder.MESH_SEQUENTIAL_ENCODING)
    const length = codec.EncodeToDracoBuffer(false, data)
    const bytes = Uint8Array.from({ length }, (_, i) => data.GetValue(i))
    const compression = { bufferView: 0, attributes: { POSITION, TEXCOORD_0, WEIGHTS_1, JOINTS_1, WEIGHTS_0, JOINTS_0 } }
    const attributes = { POSITION: 0, TEXCOORD_0: 1, WEIGHTS_0: 2, WEIGHTS_1: 3, JOINTS_0: 4, JOINTS_1: 5 }
    const part = { attributes, extensions: { [extension]: compression } }
    const doc = {
      asset: { version: '2.0' },
      extensionsRequired: [extension],
      meshes: [{ primitives: [part] }],
      buffers: [{ byteLength: length }],
      bufferViews: [{ buffer: 0, byteLength: length }],
      accessors: [
        { count: 4, type: 'VEC3', componentType: 5126 },
        { count: 4, type: 'VEC2', componentType: 5123, normalized: true },
        { count: 4, type: 'VEC4', componentType: 5121, normalized: true },
        { count: 4, type: 'VEC4', componentType: 5123, normalized: true },
        { count: 4, type: 'VEC4', componentType: 5121 },
        { count: 4, type: 'VEC4', componentType: 5123 },
      ],
    }
    return { doc, bytes, uv, compression }
  })
}

it.each([true, false])('normalizes compressed integer UVs exactly once (Draco normalized: %s)', (normalized) => {
  const { doc, bytes, uv } = skinFixture(normalized)
  const decoded = readDracoGltfMesh(glb(doc, bytes), decoder)
  expect(decoded.uvs).toEqual(Float32Array.from(uv, value => value / 65535))
})

const rig = {
  scenes: [{ nodes: [0, 1, 2, 3, 4, 5, 6, 7] }],
  nodes: [{ mesh: 0, skin: 0 }, {}, {}, {}, {}, {}, {}, {}],
  skins: [{ joints: [1, 2, 3, 4, 5, 6, 7] }],
}

function renderer() {
  return {
    createMesh: vi.fn((_vertices: Float32Array): Mesh3D => ({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], visible: true, dispose: vi.fn() })),
  }
}

it.each([true, false])('packs both skin sets in Draco face order for crowds (indexed: %s)', async (indexed) => {
  const { doc, bytes } = skinFixture(indexed)
  Object.assign(doc.meshes[0].primitives[0], { material: 0 })
  if (indexed) {
    Object.assign(doc.meshes[0].primitives[0], { indices: 6 })
    doc.accessors.push({ count: 6, type: 'SCALAR', componentType: 5123 })
  }
  const source = { ...doc, ...rig, materials: [{ alphaMode: 'BLEND' }] }
  const blend = vi.fn(crowdBlend)
  const crowd = await loadGltfCrowd(renderer(), withDracoGltf(glb(source, bytes), decoder), 2, { blend })
  const [, vertices, { data, stride }] = blend.mock.calls[0]
  expect(vertices.filter((_, i) => i % 6 < 3)).toEqual(new Float32Array([-1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0, 0]))
  expect(data.filter((_, i) => i % stride === 0)).toEqual(new Float32Array([1, 2, 3, 3, 2, 0]))
  expect(data.filter((_, i) => i % stride === 3)).toEqual(new Float32Array([0, 4, 5, 5, 4, 6]).map(n => n * 256))
  expect(data.filter((_, i) => i % stride === 11)).toEqual(new Float32Array([0, 2 / 3, 1 / 3, 1 / 3, 2 / 3, 1]))
  crowd.dispose()
})

it('animates repeated vertices through the second compressed joint set without fetching other meshes', async () => {
  const { doc, bytes } = skinFixture(true)
  const track = new Float32Array([0, 1, 0, 0, 0, 3, 0, 0])
  const unused = { attributes: { POSITION: 8 }, indices: 9, extensions: { [extension]: { attributes: { POSITION: 0 }, bufferView: 2 } } }
  const source = {
    ...doc,
    ...rig,
    animations: [{ samplers: [{ input: 6, output: 7 }], channels: [{ sampler: 0, target: { node: 6, path: 'translation' } }] }],
    meshes: [...doc.meshes, { primitives: [unused] }],
    buffers: [...doc.buffers, { uri: 'track.bin', byteLength: track.byteLength }, { uri: 'unused.drc', byteLength: bytes.length }],
    bufferViews: [...doc.bufferViews, { buffer: 1, byteLength: track.byteLength }, { buffer: 2, byteLength: bytes.length }],
    accessors: [
      ...doc.accessors,
      { type: 'SCALAR', count: 2, componentType: 5126, bufferView: 1 },
      { type: 'VEC3', count: 2, componentType: 5126, bufferView: 1, byteOffset: 8 },
      doc.accessors[0],
      { type: 'SCALAR', count: 6, componentType: 5123 },
    ],
  }
  const host = renderer()
  const animation = await loadGltfAnimation(host, withDracoGltf(glb(source, bytes), decoder), {
    resolveBuffer(uri) {
      expect(uri).toBe('track.bin')
      return track.buffer
    },
  })
  const vertices = host.createMesh.mock.calls[0][0]
  const x = () => vertices.filter((_, i) => i % 6 === 0)
  expect(x()).toEqual(new Float32Array([-1, 0, 0, 0, 0, 1]))
  animation.play(0)
  animation.seek(1)
  expect(x()).toEqual(new Float32Array([-1, 0, 1, 1, 0, 1]))
  animation.dispose()
})

it('applies compressed RGB through the scene accessor and expands reused vertex colors in face order', async () => {
  const { doc, data, compression } = fixture()
  compression.attributes.COLOR_0 = compression.attributes.NORMAL
  delete compression.attributes.NORMAL
  const part = { ...doc.meshes[0].primitives[0], attributes: { POSITION: 1, COLOR_0: 2, TEXCOORD_0: 3 } }
  const source = { ...doc, meshes: [{ primitives: [part] }], scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }] }
  const host = renderer()
  const scene = await loadGltfScene(host, withDracoGltf(glb(source, data), decoder))
  const colors = host.createMesh.mock.calls[0][0].filter((_, i) => i % 6 >= 3)
  expect(colors).toEqual(new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0]))
  scene.dispose()
})

it('rejects malformed compressed skin channels without poisoning the decoder', () => {
  const { doc, bytes, compression } = skinFixture(false)
  const read = () => loadGltfMesh(withDracoGltf(glb(doc, bytes), decoder))
  doc.accessors[3].count = 3
  expect(read).toThrow(/count/)
  doc.accessors[3].count = 4
  doc.accessors[4].normalized = true
  expect(read).toThrow(/component/)
  doc.accessors[4].normalized = false
  const id = compression.attributes.JOINTS_0
  compression.attributes.JOINTS_0 = compression.attributes.TEXCOORD_0
  expect(read).toThrow(/JOINTS_0/)
  compression.attributes.JOINTS_0 = id
  expect(read().vertices[30]).toBe(1)
})

it('resolves the selected external primitive and reads inline compressed data without a resolver', () => {
  const { doc, data } = fixture()
  const selected = { ...doc, meshes: [{ primitives: [] }, { primitives: [{}, doc.meshes[0].primitives[0]] }] }
  const source = (uri: string) => JSON.stringify({ ...selected, buffers: [{ byteLength: data.length, uri }] })
  const options = { mesh: 1, primitive: 1 }
  expect(readDracoGltfMesh(source('mesh.bin'), decoder, { ...options, resolveBuffer(uri) {
    expect(uri).toBe('mesh.bin')
    return data.buffer
  } })).toEqual(mesh)
  expect(readDracoGltfMesh(source(`data:application/octet-stream;base64,${btoa(String.fromCharCode(...data))}`), decoder, options)).toEqual(mesh)
})

it('reads uncompressed attributes and primitives without requiring a second GLB parse', () => {
  const { doc, data, compression } = fixture()
  const positions = mesh.positions
  const offset = Math.ceil(data.length / 4) * 4
  const combined = new Uint8Array(offset + positions.byteLength)
  combined.set(data)
  combined.set(new Uint8Array(positions.buffer), offset)
  const mixed = {
    ...doc,
    buffers: [{ byteLength: combined.length }],
    bufferViews: [...doc.bufferViews, { buffer: 0, byteOffset: offset, byteLength: positions.byteLength }],
    accessors: [...doc.accessors],
  }
  Object.assign(mixed.accessors[2], { bufferView: 1 })
  delete compression.attributes.NORMAL
  expect(readDracoGltfMesh(glb(mixed, combined), decoder)).toEqual({ ...mesh, normals: positions })
  const plain = {
    ...mixed,
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ ...mixed.accessors[2], count: 3 }],
  }
  expect(readDracoGltfMesh(glb(plain, combined), decoder)).toEqual({ positions: positions.slice(0, 9), indices: new Uint16Array([0, 1, 2]) })
})

it('only applies sparse overlays to attributes outside the Draco stream', () => {
  const { doc, data, compression } = fixture()
  const offset = Math.ceil(data.length / 4) * 4
  const combined = new Uint8Array(offset + 12)
  combined.set(data)
  combined[offset] = 3
  new Float32Array(combined.buffer, offset + 4).set([2, 0.25])
  doc.buffers[0]!.byteLength = combined.length
  doc.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: 1 }, { buffer: 0, byteOffset: offset + 4, byteLength: 8 })
  const sparse = { count: 1, indices: { bufferView: 1, componentType: 5121 }, values: { bufferView: 2 } }
  Object.assign(doc.accessors[3]!, { sparse })
  const read = () => readDracoGltfMesh(withSparseGltf(glb(doc, combined)), decoder)
  expect(read).toThrow(/Draco accessor/)
  delete compression.attributes.TEXCOORD_0
  expect(read()).toEqual({ ...mesh, uvs: new Float32Array([0, 0, 0, 0, 0, 0, 2, 0.25]) })
  const source = withDracoGltf(withSparseGltf(glb(doc, combined)), decoder)
  expect(loadGltfMesh(source).uvs).toEqual(new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0.25]))
  Object.assign(doc.accessors[0]!, { sparse })
  expect(read).toThrow(/Draco accessor/)
})

it('rejects invalid source mesh data before it can be encoded', () => {
  expect(() => encodeDracoMesh({ ...mesh, indices: new Uint16Array([0, 1, 4]) }, encoder)).toThrow(/index/)
  expect(() => encodeDracoMesh({ ...mesh, uvs: new Float32Array(7) }, encoder)).toThrow(/TEXCOORD_0/)
  expect(() => encodeDracoMesh({ ...mesh, normals: new Float32Array(12).fill(Number.NaN) }, encoder)).toThrow(/NORMAL/)
})

it('rejects truncated streams, point clouds and invalid unique IDs, then reuses the decoder', () => {
  const { bytes, attributes } = encodeDracoMesh(mesh, encoder)
  expect(() => decodeDracoMesh(bytes.subarray(0, 4), decoder)).toThrow(/header/)
  expect(() => decodeDracoMesh(bytes.subarray(0, 14), decoder)).toThrow(/Draco mesh/)
  const points = bytes.slice()
  points[7] = 0
  expect(() => decodeDracoMesh(points, decoder)).toThrow(/triangular/)
  expect(() => decodeDracoMesh(bytes, decoder, { POSITION: 100 })).toThrow(/POSITION/)
  expect(() => decodeDracoMesh(bytes, decoder, { POSITION: attributes.TEXCOORD_0 })).toThrow(/POSITION/)
  expect(decodeDracoMesh(bytes, decoder)).toEqual(mesh)
})

it('rejects malformed compressed views, inconsistent accessor metadata and unsupported required extensions', () => {
  const { doc, data } = fixture()
  const read = () => readDracoGltfMesh(glb(doc, data), decoder)
  doc.bufferViews[0].byteLength++
  expect(read).toThrow(/range/)
  doc.bufferViews[0].byteLength--
  doc.accessors[0].count = 3
  expect(read).toThrow(/count/)
  doc.accessors[0].count = 6
  doc.accessors[1].componentType = 5123
  expect(read).toThrow(/component/)
  doc.accessors[1].componentType = 5126
  doc.extensionsRequired.push('EXT_unknown')
  expect(read).toThrow(/asset/)
})
