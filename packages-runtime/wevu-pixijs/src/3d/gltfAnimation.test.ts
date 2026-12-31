import type { Mesh3D, Mesh3DOptions } from './types'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'
import { expect, it, vi } from 'vitest'
import { boneTexture, crowdBlend } from '../gltf'
import { withGltfMorphs, withSparseGltf } from '../studio/character'
import { withMeshoptGltf } from '../studio/compressedGltf'
import { createCrowdLod } from './crowdLod'
import { loadGltfAnimation } from './gltfAnimation'
import { loadGltfCrowd } from './gltfCrowd'
import { createMaterial3D } from './material'
import { createMeshRenderer3D, createRenderer3D } from './renderer'

function fixture() {
  const bytes = new ArrayBuffer(512)
  const floats = new Float32Array(bytes)
  floats.set([1, 0, 0, 0, 1, 0, 0, 0, 1])
  new Uint8Array(bytes, 36, 12).set([0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0])
  new Uint8Array(bytes, 48, 12).set([60, 60, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0])
  floats.set([0, 2], 15)
  floats.set([1, 0, 0, 5, 0, 0], 17)
  floats.set([0, 0, 0, 1, 0, 0, -Math.SQRT1_2, -Math.SQRT1_2], 23)
  floats.set([0, 0, 0, 1, 0, 0, 4, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0], 31)
  for (const offset of [49, 65]) {
    floats.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, offset === 49 ? -1 : 0, 0, 0, 1], offset)
  }
  new Uint16Array(bytes, 324, 6).set([0, 1, 2, 2, 1, 0])
  const source = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ translation: [3, 0, 0], children: [1, 2] }, { mesh: 0, skin: 0, translation: [10, 0, 0] }, { children: [3] }, { translation: [1, 0, 0] }],
    skins: [{ joints: [3, 2], inverseBindMatrices: 7 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 }, indices: 8 }] }],
    buffers: [{ uri: 'skin.bin', byteLength: 512 }],
    bufferViews: [{ buffer: 0, byteLength: 512 }],
    accessors: [
      { type: 'VEC3', count: 3, componentType: 5126, bufferView: 0 },
      { type: 'VEC4', count: 3, componentType: 5121, bufferView: 0, byteOffset: 36 },
      { type: 'VEC4', count: 3, componentType: 5121, normalized: true, bufferView: 0, byteOffset: 48 },
      { type: 'SCALAR', count: 2, componentType: 5126, bufferView: 0, byteOffset: 60 },
      { type: 'VEC3', count: 2, componentType: 5126, bufferView: 0, byteOffset: 68 },
      { type: 'VEC4', count: 2, componentType: 5126, bufferView: 0, byteOffset: 92 },
      { type: 'VEC3', count: 6, componentType: 5126, bufferView: 0, byteOffset: 124 },
      { type: 'MAT4', count: 2, componentType: 5126, bufferView: 0, byteOffset: 196 },
      { type: 'SCALAR', count: 6, componentType: 5123, bufferView: 0, byteOffset: 324 },
    ],
    animations: ['LINEAR', 'STEP', 'CUBICSPLINE', 'LINEAR'].map((interpolation, i) => ({
      name: `clip${i}`,
      samplers: [{ input: 3, output: [4, 4, 6, 5][i], interpolation }],
      channels: [{ sampler: 0, target: { node: i === 3 ? 2 : 3, path: i === 3 ? 'rotation' : 'translation' } }],
    })),
  }
  const dispose = vi.fn()
  const renderer = {
    createMesh: vi.fn((_vertices: Float32Array, _setup?: Mesh3DOptions): Mesh3D => ({ position: [0, 0, 0], scale: [1, 1, 1], rotation: [0, 0, 0], visible: true, dispose })),
  }
  return { source, floats, bytes, renderer, dispose, load: () => loadGltfAnimation(renderer, source, { resolveBuffer: () => bytes }) }
}

it('uses joint order, inverse binds and normalized weights without applying mesh translation twice', async () => {
  const f = fixture()
  const scene = await f.load()
  const [v, setup] = f.renderer.createMesh.mock.calls[0]!
  expect(scene.meshes[0]!.position).toEqual([0, 0, 0])
  expect(v[0]).toBe(4)
  scene.play('clip0', { speed: 2, loop: false })
  scene.advance(0.5)
  expect(v[0]).toBe(5)
  expect(v[30]).toBe(5)
  expect(v[6]).toBe(5)
  expect(setup!.dynamic!.dirty).toBe(true)
  scene.pause()
  scene.advance(1)
  expect(scene.time).toBe(1)
  scene.resume()
  scene.advance(2)
  expect(scene.playing).toBe(false)
  expect(v[0]).toBe(6)
  scene.stop()
  expect(v[0]).toBe(4)
  scene.dispose()
  scene.dispose()
  expect(f.dispose).toHaveBeenCalledOnce()
  expect(() => scene.play()).toThrow()
})

it('shares one decompressed view across inverse binds, normalized skin weights, keys and indices without leaking buffers between loads', async () => {
  await MeshoptEncoder.ready
  const { source, renderer, bytes } = fixture()
  const extension = 'EXT_meshopt_compression'
  const encoded = MeshoptEncoder.encodeGltfBuffer(new Uint8Array(bytes), 128, 4, 'ATTRIBUTES').slice().buffer
  const data = await withMeshoptGltf({
    ...source,
    extensionsRequired: [extension],
    buffers: [{ uri: 'skin.bin', byteLength: encoded.byteLength }, { byteLength: 512 }],
    bufferViews: [{ buffer: 1, byteLength: 512, extensions: {
      [extension]: { buffer: 0, byteLength: encoded.byteLength, mode: 'ATTRIBUTES', count: 128, byteStride: 4 },
    } }],
  }, MeshoptDecoder)
  const first = await loadGltfAnimation(renderer, data, { resolveBuffer: () => encoded })
  first.play('clip0')
  first.advance(1)
  expect(renderer.createMesh.mock.calls[0]![0][0]).toBe(5)
  await expect(loadGltfAnimation(renderer, data, { resolveBuffer: () => encoded.slice(1) })).rejects.toThrow(/buffer size/)
  first.advance(0.5)
  expect(renderer.createMesh.mock.calls[0]![0][0]).toBe(5.5)
  first.dispose()
})

function morphFixture() {
  const f = fixture()
  const { source, floats, bytes, renderer } = f
  const mesh = Object.assign(source.meshes[0]!, { weights: [0, 0, 0, -1] })
  const primitive = Object.assign(mesh.primitives[0]!, { targets: [{ POSITION: 0 }, { POSITION: 0 }, { POSITION: 0 }, { POSITION: 9, NORMAL: 9 }] })
  Object.assign(primitive.attributes, { NORMAL: 0 })
  const node = Object.assign(source.nodes[1]!, { weights: [0, 0, 0, 0.5] })
  Object.assign(source.nodes[2]!, { scale: [2, 3, 1] })
  floats.set([0, 1, 0, 0, 0, 2, 3, 0, 0], 84)
  floats.set([0, 0, 0, 0, 0, 0, 0, 2], 93)
  floats[112] = 4 // 第 0 帧的第 4 个出切线
  floats[120] = 2 // 第 1 帧的第 4 个值
  source.accessors.push(
    { ...source.accessors[0]!, byteOffset: 336 },
    { ...source.accessors[3]!, byteOffset: 372, count: 8 },
    { ...source.accessors[3]!, byteOffset: 404, count: 24 },
  )
  for (const interpolation of ['LINEAR', 'STEP', 'CUBICSPLINE']) {
    source.animations.push({
      name: interpolation,
      samplers: [{ input: 3, output: interpolation === 'CUBICSPLINE' ? 11 : 10, interpolation }],
      channels: [{ sampler: 0, target: { node: 1, path: 'weights' } }],
    })
  }
  const options = { resolveBuffer: () => bytes }
  const data = withGltfMorphs(source)
  return { ...f, mesh, primitive, node, options, data, load: () => loadGltfAnimation(renderer, data, options) }
}

it('morphs indexed positions and normals before skinning, keeping shared mesh instances and loads independent', async () => {
  const f = morphFixture()
  new Uint16Array(f.bytes, 324, 6).set([2, 1, 0, 0, 1, 2])
  f.source.nodes[0]!.children!.push(4)
  f.source.animations.find(a => a.name === 'STEP')!.channels.push({ sampler: 0, target: { node: 4, path: 'weights' } })
  const sibling = { mesh: 0, matrix: [1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }
  const data = withGltfMorphs({ ...f.source, nodes: [...f.source.nodes, sibling] })
  const scene = await loadGltfAnimation(f.renderer, data, f.options)
  const other = await loadGltfAnimation(f.renderer, data, f.options)
  const [vertices, setup] = f.renderer.createMesh.mock.calls[0]!
  const normals = setup!.normals!
  const second = f.renderer.createMesh.mock.calls[1]![0]
  expect(vertices[13]).toBe(1.5)
  expect(second[13]).toBe(-2)
  scene.play('LINEAR', { loop: false })
  scene.advance(1)
  expect(vertices[13]).toBe(3)
  expect(vertices[19]).toBe(3)
  expect(vertices[8]).toBe(2)
  expect(normals[6]).toBeCloseTo(3 / Math.sqrt(13))
  expect(normals[10]).toBeCloseTo(2 / Math.sqrt(13))
  expect(second[13]).toBe(-2)
  expect(f.renderer.createMesh.mock.calls[2]![0][13]).toBe(1.5)
  scene.play('clip0', { fade: 1 })
  scene.advance(0.5)
  expect(vertices[13]).toBe(3) // (1.5 + 0.5) / 2，再乘关节缩放
  scene.advance(0.5)
  expect(vertices[13]).toBe(1.5)
  scene.play('STEP')
  scene.seek(1.99)
  expect(vertices[13]).toBe(0)
  scene.seek(2)
  expect(vertices[13]).toBe(6)
  expect(second[13]).toBe(4)
  scene.play('CUBICSPLINE')
  scene.seek(1)
  expect(vertices[13]).toBe(6)
  scene.stop()
  expect(vertices[13]).toBe(1.5)
  expect(second[13]).toBe(-2)
  scene.dispose()
  other.dispose()
})

it('cross-fades four signed weights as scalars, not a shortest-arc quaternion', async () => {
  const f = morphFixture()
  f.node.weights[3] = -1
  const scene = await f.load()
  scene.play('LINEAR', { fade: 2 })
  scene.advance(1)
  const [vertices, setup] = f.renderer.createMesh.mock.calls[0]!
  expect(vertices[1]).toBe(0)
  expect(setup!.normals![0]).toBe(1)
  scene.stop()
  expect(vertices[1]).toBe(-3)
  scene.dispose()
})

it('rejects mismatched morph shapes and releases meshes on malformed scalar tracks', async () => {
  const f = morphFixture()
  await expect(loadGltfAnimation(f.renderer, f.source, { ...f.options, skinning: 'gpu' })).rejects.toThrow(/withGltfMorphs/)
  f.node.weights.pop()
  await expect(f.load()).rejects.toThrow(/morph weights/)
  f.node.weights.push(0)
  const mismatched = { ...f.primitive, targets: f.primitive.targets.slice(1) }
  f.mesh.primitives.push(mismatched)
  await expect(f.load()).rejects.toThrow(/morph target count/)
  f.mesh.primitives.pop()
  f.source.accessors[9]!.count = 2
  await expect(f.load()).rejects.toThrow(/morph attribute size/)
  f.source.accessors[9]!.count = 3
  f.source.accessors[11]!.count = 8
  await expect(f.load()).rejects.toThrow(/morph keyframes/)
  expect(f.dispose).toHaveBeenCalledOnce()
  f.source.accessors[10]!.type = 'VEC4'
  await expect(f.load()).rejects.toThrow(/accessor/)
  expect(f.dispose).toHaveBeenCalledTimes(2)
})

function eightJoints() {
  const f = fixture()
  const { source, bytes } = f
  const primitive = source.meshes[0]!.primitives[0]!
  const attributes = Object.assign(primitive.attributes, { JOINTS_1: 9, WEIGHTS_1: 10 })
  source.nodes[0]!.children!.push(4, 5, 6, 7, 8, 9)
  for (let i = 2; i <= 7; i++) {
    source.nodes.push({ translation: [i, 0, 0] })
  }
  Object.assign(source, { skins: [{ joints: [2, 4, 5, 6, 7, 8, 9, 3] }] })
  source.accessors.push({ ...source.accessors[1]!, byteOffset: 336 }, { ...source.accessors[2]!, componentType: 5123, byteOffset: 348 })
  new Uint8Array(bytes, 36, 12).set([0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0])
  new Uint8Array(bytes, 48, 12).set([1, 2, 3, 4, 0, 0, 0, 0, 255, 0, 0, 0])
  new Uint8Array(bytes, 336, 12).set([4, 5, 6, 7, 0, 0, 0, 7])
  new Uint16Array(bytes, 348, 12).set([5 * 257, 6 * 257, 7 * 257, 8 * 257, 0, 0, 0, 65535])
  return { ...f, primitive, attributes }
}

it('normalizes all eight influences together and animates an indexed vertex driven solely by the last joint', async () => {
  const f = eightJoints()
  const scene = await f.load()
  const [vertices] = f.renderer.createMesh.mock.calls[0]!
  expect(vertices[0]).toBeCloseTo(4 + 147 / 36)
  expect(vertices[6]).toBe(4)
  scene.play(0)
  scene.seek(2)
  expect(vertices[0]).toBeCloseTo(4 + 179 / 36)
  expect(vertices[30]).toBe(vertices[0])
  expect(vertices[6]).toBe(8)
  expect(vertices[12]).toBe(3)
  scene.dispose()
})

it('rejects unpaired, mismatched or invalid extra influences without silently truncating', async () => {
  const f = eightJoints()
  Reflect.deleteProperty(f.attributes, 'WEIGHTS_1')
  await expect(f.load()).rejects.toThrow(/accessor/)
  f.attributes.WEIGHTS_1 = 10
  f.source.accessors[10]!.count = 2
  await expect(f.load()).rejects.toThrow(/skin count/)
  f.source.accessors[10]!.count = 3
  new Uint8Array(f.bytes)[339] = 8
  await expect(f.load()).rejects.toThrow(/influence/)
  new Uint8Array(f.bytes)[339] = 7
  new Uint16Array(f.bytes, 348)[7] = 0
  await expect(f.load()).rejects.toThrow(/zero weight sum/)
  Object.assign(f.attributes, { JOINTS_2: 9, WEIGHTS_2: 10 })
  await expect(f.load()).rejects.toThrow(/eight weights/)
  expect(f.renderer.createMesh).not.toHaveBeenCalled()
})

// 记录 WebGL 边界实际提交的矩阵、实例基址与混合状态，不模拟着色器执行。
function submissions(instanced: boolean, texture: boolean, globalSort = false, joints = 8, vectors = 80) {
  let depth = false
  let blend = false
  let alpha = 0
  let bound: Float32Array
  let palette: Float32Array
  const pointers = new Map<number, { data: Float32Array, offset: number, stride: number }>()
  const draws: number[][] = []
  const buffers = new Map<object, Float32Array>()
  let buffer: object
  let page: { data: Float32Array }
  let uploads = 0
  function attribute(slot: number, index: number, channel = 0) {
    const p = pointers.get(slot)!
    return p.data[p.offset + p.stride * index + channel]!
  }
  function submit(_mode: string, _first: number, _count: number, instances = 1) {
    const matrices = texture ? page.data : palette
    const zs = Array.from({ length: instances }, (_, i) => matrices[(instanced ? attribute(7, i) : 0) * 16 + 14]!)
    draws.push([alpha, Number(depth), Number(blend), ...zs])
  }
  const host: Record<string, unknown> = {
    drawingBufferWidth: 64,
    drawingBufferHeight: 64,
    getContextAttributes: () => ({ depth: true }),
    getError: () => 'NO_ERROR',
    createBuffer: () => ({}),
    createProgram: () => ({}),
    createShader: () => ({}),
    getShaderParameter: () => true,
    getProgramParameter: () => 1,
    getActiveUniform: () => ({ name: texture ? 'uBones' : 'uSkin[0]', type: 'FLOAT_MAT4', size: instanced ? 16 : joints }),
    getUniformLocation: (_: object, name: string) => name,
    getAttribLocation: (_: object, name: string) => ['aJoints', 'aWeights', 'aWeights1', 'aSkinBase'].indexOf(name) + 4,
    getParameter: (name: string) => name === 'MAX_VERTEX_UNIFORM_VECTORS' ? vectors : 8,
    getExtension: (name: string) => name === 'OES_texture_float' ? texture : instanced ? { drawArraysInstancedANGLE: submit, vertexAttribDivisorANGLE: vi.fn() } : null,
    createTexture: () => ({}),
    bindTexture(_: string, handle: typeof page) { page = handle },
    texSubImage2D(...args: unknown[]) {
      const matrices = args[8] as Float32Array
      if (matrices.length > 16) {
        page.data = matrices.slice()
        uploads++
      }
    },
    drawArrays: submit,
    depthMask(value: boolean) { depth = value },
    enable(name: string) {
      if (name === 'BLEND') {
        blend = true
      }
    },
    disable(name: string) {
      if (name === 'BLEND') {
        blend = false
      }
    },
    uniform1f(name: string, value: number) {
      if (name === 'uMeshAlpha') {
        alpha = value
      }
    },
    uniformMatrix4fv(name: string, _: boolean, value: Float32Array) {
      if (name === 'uSkin[0]') {
        palette = value.slice()
      }
    },
    bindBuffer(_: string, handle: object) {
      buffer = handle
      bound = buffers.get(buffer)!
    },
    bufferData(_: string, value: Float32Array) {
      bound = value.slice()
      buffers.set(buffer, bound)
    },
    bufferSubData(_: string, offset: number, value: Float32Array) { bound.set(value, offset / 4) },
    vertexAttribPointer(slot: number, size: number, _type: string, _normalized: boolean, stride: number, offset: number) {
      pointers.set(slot, { data: bound, offset: offset / 4, stride: stride / 4 || size })
    },
  }
  const gl = new Proxy(host, {
    get: (target, key: string) => target[key] ?? (/^[A-Z]/.test(key) ? key : vi.fn()),
  })
  const canvas = { width: 64, height: 64, getContext: () => gl }
  const renderer = globalSort ? createRenderer3D(canvas, { transparentSort: 'back-to-front' }) : createMeshRenderer3D(canvas)
  return {
    renderer,
    draws,
    attribute,
    state: () => [depth, blend],
    get uploads() { return uploads },
  }
}

it.each([true, false])('uploads sparse morphs in local space before GPU skinning (outer morph reader: %s)', async (outer) => {
  const f = morphFixture()
  const { renderer, attribute } = submissions(false, false, false, 2)
  const views = [
    { buffer: 0, byteOffset: 324, byteLength: 2 },
    { buffer: 0, byteOffset: 336, byteLength: 12 },
  ]
  f.source.bufferViews.push(...views)
  Reflect.deleteProperty(f.source.accessors[9]!, 'bufferView')
  Reflect.deleteProperty(f.source.accessors[9]!, 'byteOffset')
  Object.assign(f.source.accessors[9]!, {
    sparse: { count: 1, indices: { bufferView: 1, componentType: 5123 }, values: { bufferView: 2 } },
  })
  const data = outer ? withGltfMorphs(withSparseGltf(f.source)) : withSparseGltf(f.data)
  const scene = await loadGltfAnimation(renderer, data, {
    ...f.options,
    skinning: 'gpu',
    material: () => createMaterial3D({ normals: true }),
  })
  expect(scene.skinning).toBe('gpu')
  renderer.render(scene.meshes)
  expect(attribute(0, 0, 1)).toBe(0.5)
  scene.play('LINEAR')
  scene.seek(1)
  renderer.render(scene.meshes)
  expect(attribute(0, 5, 1)).toBe(1)
  expect(attribute(0, 1, 2)).toBe(0)
  expect(attribute(3, 5, 1)).toBeCloseTo(Math.SQRT1_2)
  expect(attribute(5, 0)).toBe(0.5)
  scene.dispose()
  renderer.dispose()
})

it('keeps morphs on auto fallback and rejects a forced GPU skin above the uniform limit', async () => {
  const f = morphFixture()
  const { renderer } = submissions(false, false, false, 2, 20)
  const createMesh = vi.spyOn(renderer, 'createMesh')
  await expect(loadGltfAnimation(renderer, f.data, { ...f.options, skinning: 'gpu' })).rejects.toThrow(/uniforms/)
  const scene = await loadGltfAnimation(renderer, f.data, { ...f.options, skinning: 'auto' })
  expect(scene.skinning).toBe('cpu')
  expect(scene.fallbackReason).toMatch(/uniforms/)
  scene.play('LINEAR')
  scene.seek(1)
  expect(createMesh.mock.lastCall![0][1]).toBe(3)
  scene.dispose()
  renderer.dispose()
})

it.each(['texture', 'uniform', 'single'])('sorts BLEND instances across primitives and palette pages while preserving the opaque pass (%s)', async (mode) => {
  const f = eightJoints()
  const instanced = mode !== 'single'
  const texture = mode === 'texture'
  const host = submissions(instanced, texture)
  const { renderer, draws, attribute, state } = host
  f.floats[22] = 9
  const source = {
    ...f.source,
    materials: [0.5, 1, 0.25].map(alpha => ({
      alphaMode: alpha === 1 ? 'OPAQUE' : 'BLEND',
      pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, alpha] },
    })),
    meshes: [{ primitives: [0, 1, 2].map(material => ({ ...f.primitive, material })) }],
  }
  const crowd = await loadGltfCrowd(renderer, source, 3, { resolveBuffer: () => f.bytes, blend: crowdBlend, boneTexture: texture ? boneTexture : undefined })
  crowd.actors[0]!.position[2] = 1
  crowd.actors[1]!.position[2] = -1
  crowd.meshes[2]!.position[2] = -0.25
  crowd.pack()
  renderer.render(crowd.meshes)
  expect(draws.splice(0, instanced ? 2 : 3)).toEqual(instanced
    ? [[1, 1, 0, 1, -1], [1, 1, 0, 0]]
    : [[1, 1, 0, 1], [1, 1, 0, -1], [1, 1, 0, 0]])
  expect(draws).toEqual([-1, 0, 1].flatMap(z => [[0.25, 0, 1, z], [0.5, 0, 1, z]]))
  expect(state()).toEqual([true, false])
  expect(attribute(4, 0, 3)).toBe(3 + 256 * 7)
  expect(attribute(5, 0, 3)).toBeCloseTo(4 / 36)
  expect(attribute(6, 0, 3)).toBeCloseTo(8 / 36)
  expect(attribute(6, 1, 3)).toBe(1)
  draws.length = 0
  renderer.render([crowd.meshes[0]!], { position: [0, 0, -5] })
  expect(draws).toEqual([1, 0, -1].map(z => [0.5, 0, 1, z]))
  expect(host.uploads).toBe(texture ? 2 : 0)
  draws.length = 0
  crowd.actors[2]!.visible = false
  crowd.pack()
  renderer.render([crowd.meshes[0]!])
  expect(draws).toEqual(instanced ? [[0.5, 0, 1, -1, 1]] : [[0.5, 0, 1, -1], [0.5, 0, 1, 1]])
  expect(crowd.drawCalls).toBe(draws.length)
  draws.length = 0
  // 仅第八个关节前移，使几何重心顺序与角色原点顺序相反。
  crowd.actors[1]!.play(0)
  crowd.actors[1]!.seek(2)
  crowd.pack()
  renderer.render([crowd.meshes[0]!])
  expect(draws).toEqual(instanced ? [[0.5, 0, 1, 1, -1]] : [[0.5, 0, 1, 1], [0.5, 0, 1, -1]])
  crowd.dispose()
  renderer.dispose()
})

it.each([true, false])('preserves ordinary transparent mesh ordering and breaks depth ties by input order (global: %s)', async (globalSort) => {
  const { renderer, draws } = submissions(false, false, globalSort)
  const f = eightJoints()
  Object.assign(f.primitive, { material: 0 })
  const source = { ...f.source, materials: [{ alphaMode: 'BLEND' }] }
  const options = { resolveBuffer: () => f.bytes }
  await expect(loadGltfCrowd(renderer, source, 2, options)).rejects.toThrow(/crowdBlend/)
  const crowd = await loadGltfCrowd(renderer, source, 2, { ...options, blend: crowdBlend })
  const single = await loadGltfAnimation(renderer, source, { ...options, skinning: 'gpu' })
  single.meshes[0]!.alpha = 0.5
  crowd.actors[0]!.position[2] = 2
  crowd.actors[1]!.position[2] = -2
  crowd.pack()
  const meshes = [...crowd.meshes, ...single.meshes]
  renderer.render(meshes)
  expect(draws.map(d => d[3])).toEqual(globalSort ? [-2, 0, 2] : [-2, 2, 0])
  draws.length = 0
  renderer.render(meshes, { position: [5, 0, 0] })
  expect(draws.map(d => d[3])).toEqual(globalSort ? [0, 2, -2] : [2, -2, 0])
  single.dispose()
  crowd.dispose()
  renderer.dispose()
})

it('clamps STEP, scales Hermite tangents by duration and resets channels before shortest arc SLERP', async () => {
  const f = fixture()
  const scene = await f.load()
  const [v] = f.renderer.createMesh.mock.calls[0]!
  scene.play(1)
  scene.seek(1.99)
  expect(v[0]).toBe(4)
  scene.seek(9)
  expect(v[0]).toBe(6)
  scene.play(2)
  scene.seek(1)
  expect(v[0]).toBeCloseTo(4.5)
  scene.play(3)
  scene.advance(2.5)
  expect(scene.time).toBe(0.5)
  expect(v[0]).toBeCloseTo(3 + Math.cos(Math.PI / 8))
  expect(v[1]).toBeCloseTo(Math.sin(Math.PI / 8))
  expect(() => scene.advance(Number.NaN)).toThrow()
  expect(() => scene.play('bad')).toThrow()
})

it('releases uploaded geometry on bad timelines and rejects invalid joints before upload', async () => {
  const f = fixture()
  f.floats[16] = 0
  await expect(f.load()).rejects.toThrow(/keyframe time/)
  expect(f.dispose).toHaveBeenCalledOnce()
  f.floats[16] = 2
  new Uint8Array(f.bytes)[36] = 2
  await expect(f.load()).rejects.toThrow(/influence/)
  expect(f.renderer.createMesh).toHaveBeenCalledOnce()
  expect(f.dispose).toHaveBeenCalledOnce()
})

it('advances both tracks, fades missing channels to rest and can interrupt without a pose jump', async () => {
  const f = fixture()
  const actor = await f.load()
  actor.play(0)
  actor.seek(0.5)
  actor.play(3, { fade: 1 })
  expect(actor.mixing).toBe(true)
  actor.advance(0.5)
  const parent = actor.nodes.find(n => n.index === 2)!.worldMatrix
  const child = actor.nodes.find(n => n.index === 3)!.worldMatrix
  expect(parent[0]).toBeCloseTo(Math.cos(Math.PI / 16))
  expect(child[12]).toBeCloseTo(3 + 2 * Math.cos(Math.PI / 16))
  const pose = child.slice()
  actor.play(1, { fade: 0.5 })
  expect(child).toEqual(pose)
  actor.pause()
  actor.advance(1)
  expect(child).toEqual(pose)
  actor.resume()
  actor.advance(0.5)
  expect(actor.mixing).toBe(false)
  expect(child[12]).toBeCloseTo(4)
  expect(parent[0]).toBe(1)
  expect(() => actor.play(3, { fade: -1 })).toThrow(/fade/)
  expect(actor.current).toBe(1)
})

it('uses shortest-arc quaternion mixing and cancels the transition when seeking', async () => {
  const f = fixture()
  const actor = await f.load()
  actor.play(3, { fade: 2 })
  actor.advance(1)
  const joint = actor.nodes.find(n => n.index === 2)!.worldMatrix
  expect(joint[0]).toBeCloseTo(Math.cos(Math.PI / 8))
  expect(joint[1]).toBeCloseTo(Math.sin(Math.PI / 8))
  actor.seek(2)
  expect(actor.mixing).toBe(false)
  expect(joint[1]).toBeCloseTo(1)
  actor.stop()
  expect(joint[1]).toBe(0)
})

async function lodScene() {
  const f = fixture()
  const crowd = await loadGltfCrowd(f.renderer, f.source, 8, { resolveBuffer: () => f.bytes })
  const lod = createCrowdLod(crowd, { medium: 6, far: 9, radius: 1, hysteresis: 0.5 })
  for (const actor of crowd.actors) {
    actor.play(0)
    actor.position[2] = -6
  }
  return { crowd, lod }
}

it('staggered sampling preserves time, including offscreen one-shot completion and reentry', async () => {
  const { crowd, lod } = await lodScene()
  expect(lod.classify().far).toBe(8)
  expect(lod.advance(0.1).evaluated).toBe(8)
  for (let frame = 0; frame < 4; frame++) {
    lod.classify()
    expect(lod.advance(0.1).evaluated).toBe(2)
    expect(lod.pack()).toBe(8)
  }
  const actor = crowd.actors[0]!
  expect(actor.time).toBeCloseTo(0.5)
  actor.play(0, { loop: false, fade: 0.4 })
  actor.position[0] = 100
  expect(lod.classify().visible).toBe(7)
  lod.advance(3)
  expect(lod.pack()).toBe(7)
  expect(actor.time).toBe(2)
  expect(actor.playing).toBe(false)
  expect(actor.mixing).toBe(false)
  actor.position[0] = 0
  expect(lod.classify().entered).toBe(1)
  lod.advance(0)
  expect(actor.nodes.find(n => n.index === 3)!.worldMatrix[12]).toBe(8)
  expect(lod.pack()).toBe(8)
  crowd.dispose()
})

it('respects scaled bounds, clipping planes, rotated cameras and distance hysteresis', async () => {
  const { crowd, lod } = await lodScene()
  const [first, ...other] = crowd.actors
  for (const actor of other) {
    actor.visible = false
  }
  const actor = first!
  actor.position[2] = 0
  expect(lod.classify().near).toBe(1)
  actor.position[2] = -1.25
  expect(lod.classify().near).toBe(1)
  actor.position[2] = -1.6
  expect(lod.classify().medium).toBe(1)
  actor.position[2] = -1
  expect(lod.classify().medium).toBe(1)
  actor.position[0] = 5
  expect(lod.classify().visible).toBe(0)
  actor.scale[1] = -2
  expect(lod.classify().visible).toBe(1)
  actor.scale[1] = 1
  expect(lod.classify(undefined, 2).visible).toBe(1)
  actor.position[2] = 5
  expect(lod.classify({ position: [0, 0, 5], target: [1, 0, 5] }).visible).toBe(1)
  actor.position[0] = 0
  for (const z of [7, -1000]) {
    actor.position[2] = z
    expect(lod.classify().visible).toBe(0)
  }
  actor.position[2] = 0
  actor.dispose()
  expect(lod.classify().visible).toBe(0)
  expect(lod.pack()).toBe(0)
  expect(() => lod.classify(undefined, 0)).toThrow()
  expect(() => lod.advance(-1)).toThrow()
  crowd.dispose()
})
