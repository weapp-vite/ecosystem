import type { Mesh3D, Mesh3DOptions } from './types'
import { expect, it, vi } from 'vitest'
import { withKtx2Gltf } from '../studio/compressedGltf'
import { encodeKtx2 } from '../studio/ktx2'
import { loadGltfScene } from './gltfScene'

function fixture() {
  const binary = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 0, 1, 1, 0, 1, 1, 0, 0, 0, 1, 0, 0, 1])
  const attributes = { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }
  const doc = {
    asset: { version: '2.0' },
    scene: 1,
    scenes: [{ nodes: [] }, { nodes: [0] }],
    nodes: [{ children: [1], translation: [2, 3, 4], scale: [-2, 1, 1] }, { translation: [1, 2, 3], mesh: 0 }],
    meshes: [{ primitives: [{ attributes, material: 0 }, { attributes, material: 1 }] }],
    materials: [
      { pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 0.25] } },
      { alphaMode: 'MASK', pbrMetallicRoughness: { baseColorTexture: { index: 0 }, baseColorFactor: [0, 1, 0, 0.8] } },
    ],
    textures: [{ source: 0 }],
    images: [{ uri: 'leaf.png' }],
    buffers: [{ uri: 'mesh.bin', byteLength: binary.byteLength }],
    bufferViews: [{ buffer: 0, byteLength: binary.byteLength }],
    accessors: [0, 36, 72].map(byteOffset => ({ bufferView: 0, componentType: 5126, byteOffset, count: 3, type: byteOffset === 72 ? 'VEC2' : 'VEC3' })),
  }
  const dispose = vi.fn()
  const renderer = {
    createMesh: vi.fn((_vertices: Float32Array, _options?: Mesh3DOptions): Mesh3D => ({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], visible: true, dispose })),
  }
  const options = { resolveBuffer: vi.fn(() => binary.buffer), resolveImage: vi.fn(async () => ({ width: 2, height: 2 })) }
  return { doc, renderer, options, dispose }
}

it('bakes mirrored triangles, UVs and inverse transpose normals and reuses scene resources', async () => {
  const { doc, renderer, options, dispose } = fixture()
  const scene = await loadGltfScene(renderer, { ...doc, nodes: [{ ...doc.nodes[0], children: [1, 2] }, doc.nodes[1], { mesh: 0 }] }, options)
  expect(scene.nodes.map(node => node.parent)).toEqual([null, 0, 0])
  expect(scene.meshes[0]!.position).toEqual([0, 5, 7])
  const [vertices, setup] = renderer.createMesh.mock.calls[0]!
  expect([...vertices]).toEqual([-2, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 1, 0, 0])
  expect(setup!.alpha).toBe(1)
  expect(setup!.normals![0]).toBeCloseTo(-1 / Math.sqrt(5))
  expect(setup!.normals![1]).toBeCloseTo(2 / Math.sqrt(5))
  expect([...setup!.uvs!]).toEqual([0, 0, 0, 1, 1, 0])
  expect(renderer.createMesh.mock.calls[1]![1]!.alphaCutoff).toBeCloseTo(0.625)
  expect(options.resolveBuffer).toHaveBeenCalledTimes(1)
  expect(options.resolveImage).toHaveBeenCalledExactlyOnceWith({ uri: 'leaf.png' }, 0)
  scene.dispose()
  scene.dispose()
  expect(dispose).toHaveBeenCalledTimes(4)
})

it('shares a KTX2 mip across texture indices while still resolving ordinary PNGs with the scene loader', async () => {
  const { doc, renderer, options } = fixture()
  const tex = new Uint8Array([0, 177, 202, 201])
  const resolveImage = vi.fn(() => encodeKtx2([{ width: 2, height: 2, rgba: new Uint8Array(16) }, { width: 1, height: 1, rgba: tex }]))
  const model = {
    ...doc,
    extensionsRequired: ['KHR_texture_basisu'],
    materials: [0, 1, 2].map(index => ({ pbrMetallicRoughness: { baseColorTexture: { index } } })),
    meshes: [{ primitives: [0, 1, 2].map(material => ({ attributes: doc.meshes[0]!.primitives[0]!.attributes, material })) }],
    textures: [...doc.textures, { source: 0, extensions: { KHR_texture_basisu: { source: 1 } } }, { source: 1 }],
    images: [...doc.images, { uri: 'sky.ktx2', mimeType: 'image/ktx2' }],
  }
  const scene = await loadGltfScene(renderer, withKtx2Gltf(model, { level: 1, resolveImage }), options)
  const textures = renderer.createMesh.mock.calls.map(call => call[1]!.texture)
  expect(textures[0]).toEqual({ width: 2, height: 2 })
  expect(textures[1]).toMatchObject({ width: 1, height: 1, rgba: tex })
  expect(textures[2]).toBe(textures[1])
  expect(resolveImage).toHaveBeenCalledExactlyOnceWith('sky.ktx2')
  expect(options.resolveImage).toHaveBeenCalledExactlyOnceWith({ uri: 'leaf.png' }, 0)
  scene.dispose()
})

it('composes a matrix parent and a quaternion child, and respects explicit scene selection', async () => {
  const { doc, renderer, options } = fixture()
  const source = { ...doc, nodes: [{ matrix: [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 4, 0, 0, 1], children: [1] }, { rotation: [0, 0, 1, 1], mesh: 0 }] }
  const empty = await loadGltfScene(renderer, source, { ...options, scene: 0 })
  expect(empty.meshes).toEqual([])
  const scene = await loadGltfScene(renderer, source, options)
  expect(scene.meshes[0]!.position).toEqual([4, 0, 0])
  const [vertices] = renderer.createMesh.mock.calls[0]!
  expect(vertices[1]).toBeCloseTo(1)
  expect(vertices[6]).toBeCloseTo(-2)
})

it('rejects cycles and duplicate parents before uploading, and releases partial loads', async () => {
  const { doc, renderer, options, dispose } = fixture()
  for (const children of [[0], [1, 1]]) {
    await expect(loadGltfScene(renderer, { ...doc, nodes: [{ children }, { mesh: 0 }] }, options)).rejects.toThrow(/hierarchy/)
  }
  expect(renderer.createMesh).not.toHaveBeenCalled()
  options.resolveImage.mockRejectedValueOnce(new Error('image failed'))
  await expect(loadGltfScene(renderer, doc, options)).rejects.toThrow('image failed')
  expect(dispose).toHaveBeenCalledTimes(1)
})
