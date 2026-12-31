import { expect, it } from 'vitest'
import { loadAdaptiveGltfPbrCharacter } from './adaptiveCharacter'
import { createGeometryLod } from './geometryLod'
import { loadGltfPbrScene } from './gltfPbr'
import { loadGltfPbrCharacter } from './gltfPbrCharacter'

function fixture() {
  const bytes = new Uint8Array(512)
  const accessors: { type: string, count: number, componentType: number, normalized: boolean, byteOffset: number, bufferView: number }[] = []
  let offset = 0
  function add(type: string, count: number, data: Uint8Array | Float32Array, normalized = false) {
    const componentType = data instanceof Float32Array ? 5126 : 5121
    accessors.push({ type, count, componentType, normalized, byteOffset: offset, bufferView: 0 })
    bytes.set(new Uint8Array(data.buffer), offset)
    offset += Math.ceil(data.byteLength / 4) * 4
    return accessors.length - 1
  }
  const slope = add('VEC3', 3, new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 1]))
  const POSITION = add('VEC3', 3, new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
  const NORMAL = add('VEC3', 3, new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]))
  const TEXCOORD_0 = add('VEC2', 3, new Float32Array([0, 0, 1, 0, 0, 1]))
  const JOINTS_0 = add('VEC4', 3, new Uint8Array([0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]))
  const WEIGHTS_0 = add('VEC4', 3, new Uint8Array([255, 0, 0, 0, 200, 0, 0, 0, 64, 0, 0, 0]), true)
  const JOINTS_1 = add('VEC4', 3, new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))
  const WEIGHTS_1 = add('VEC4', 3, new Uint8Array([0, 0, 0, 0, 55, 0, 0, 0, 191, 0, 0, 0]), true)
  const indices = add('SCALAR', 6, new Uint8Array([2, 0, 1, 1, 2, 0]))
  const inverseBindMatrices = add('MAT4', 2, new Float32Array([0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 4, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -3, 0, 0, 1]))
  const h = Math.SQRT1_2
  const input = add('SCALAR', 2, new Float32Array([0, 1]))
  const attributes = { POSITION, TEXCOORD_0, JOINTS_0, WEIGHTS_0 }
  const doc = {
    asset: { version: '2.0' },
    extensionsRequired: ['KHR_materials_clearcoat'],
    scenes: [{ nodes: [0, 1, 5, 6] }],
    nodes: [
      { mesh: 0, skin: 0, translation: [99, 0, 0], scale: [-2, 1, 1] },
      { translation: [3, 0, 0], children: [2, 4] },
      { translation: [1, 0, 0], rotation: [0, 0, h, h], children: [3] },
      { mesh: 1, translation: [0, 1, 0] },
      { mesh: 1, translation: [1, 0, 0] },
      { mesh: 1, translation: [8, 0, 0], scale: [-2, 1, 1] },
      { mesh: 0, skin: 0 },
    ],
    meshes: [
      { primitives: [
        { material: 0, indices, attributes: { ...attributes, NORMAL } },
        { material: 0, indices, attributes: { ...attributes, JOINTS_1, WEIGHTS_1 } },
      ] },
      { primitives: [{ material: 0, attributes: { POSITION, NORMAL, TEXCOORD_0 } }] },
    ],
    materials: [{
      pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0.35 },
      extensions: { KHR_materials_clearcoat: { clearcoatFactor: 0.75 } },
    }],
    textures: [{ source: 0 }],
    images: [{ uri: 'skin.png' }],
    skins: [{ skeleton: 1, joints: [2, 1], inverseBindMatrices }],
    animations: [{
      name: 'turn',
      channels: [
        { sampler: 0, target: { node: 1, path: 'translation' } },
        { sampler: 1, target: { node: 2, path: 'translation' } },
        { sampler: 2, target: { node: 2, path: 'rotation' } },
      ],
      samplers: [
        { input, output: add('VEC3', 2, new Float32Array([3, 0, 0, 7, 0, 0])) },
        { input, output: add('VEC3', 2, new Float32Array([1, 0, 0, 5, 0, 0])) },
        { input, output: add('VEC4', 2, new Float32Array([0, 0, h, h, 0, 0, 1, 0])) },
      ],
    }],
    accessors,
    buffers: [{ uri: 'rig.bin', byteLength: offset }],
    bufferViews: [{ buffer: 0, byteLength: offset }],
  }
  const calls: string[] = []
  const options = {
    root: 1,
    resolveBuffer(uri: string) {
      calls.push(uri)
      return bytes.buffer
    },
    resolveImage() {
      calls.push('image')
      return { width: 1, height: 1, pixels: new Uint8Array([2, 4, 6, 255]) }
    },
  }
  return { doc, options, calls, POSITION, NORMAL, slope }
}

it('composes joint world × inverse bind, resamples absolute layers and keeps animated and static attachments aligned', async () => {
  const { doc, options } = fixture()
  await expect(loadGltfPbrScene(doc, options)).rejects.toThrow(/skin/)
  const character = await loadGltfPbrCharacter(doc, options)
  expect(character.clips).toEqual([{ name: 'turn', duration: 1 }])
  const body = character.meshes[0]!
  const prop = character.meshes[2]!
  const sibling = character.meshes[3]!
  const fixed = character.meshes[4]!
  expect(body.position).toEqual([0, 0, 0])
  expect(body.geometry.positions[3]).toBe(1)
  const palette = body.skin!.matrices
  expect(palette[0]).toBeCloseTo(1)
  expect(palette[12]).toBeCloseTo(0)
  expect(palette[28]).toBe(0)
  body.position[0] = 20
  const end = { clip: 'turn', time: 1, loop: false }
  expect(character.sample([end])).toBe(character.meshes)
  expect(palette[0]).toBeCloseTo(0)
  expect(palette[1]).toBeCloseTo(1)
  expect(palette[12]).toBeCloseTo(12)
  expect(palette[13]).toBeCloseTo(-4)
  expect(palette[28]).toBe(4)
  expect(prop.skin!.matrices[12]).toBeCloseTo(12)
  expect(prop.skin!.matrices[13]).toBeCloseTo(-1)
  expect(sibling.skin).toBeUndefined()
  expect(sibling.position).toEqual([8, 0, 0])
  expect(fixed.skin).toBeUndefined()
  expect(fixed.geometry.positions[3]).toBe(-2)
  const snapshot = palette.slice()
  character.sample([{ clip: 0, time: 0.5, mask: { 1: 0.5 } }])
  expect(palette[12]).toBeCloseTo(1)
  expect(sibling.position[0]).toBe(5)
  character.sample([end])
  expect(body.skin!.matrices).toBe(palette)
  expect(palette).toEqual(snapshot)
  character.sample([])
  expect(palette[12]).toBeCloseTo(0)
  expect(sibling.position[0]).toBe(4)
  expect(body.position[0]).toBe(20)
})

it('shares local deltas, not node weights, and samples morph tracks before the animated palette', async () => {
  const { doc, options, POSITION, NORMAL, slope } = fixture()
  const [body, flat] = doc.meshes[0]!.primitives
  const animation = doc.animations[0]!
  const time = animation.samplers[0]!.input
  const character = await loadGltfPbrCharacter({
    ...doc,
    nodes: doc.nodes.map((node, i) => i === 0 ? { ...node, weights: [0.75] } : node),
    meshes: [
      { weights: [0.25], primitives: [
        { ...body, targets: [{ POSITION, NORMAL }] },
        { ...flat, targets: [{ POSITION: slope }] },
      ] },
      { primitives: [{ ...doc.meshes[1]!.primitives[0], targets: [{ NORMAL }] }] },
    ],
    animations: [{
      ...animation,
      channels: [...animation.channels, { sampler: 3, target: { node: 0, path: 'weights' } }],
      samplers: [...animation.samplers, { input: time, output: time }],
    }],
  }, options)
  const a = character.meshes[0]!
  const b = character.meshes[1]!
  const copy = character.meshes[5]!
  const fixed = character.meshes[4]!
  const { targets, weights } = a.morph!
  expect(weights).toEqual([0.75])
  expect(targets[0]!.normals).toEqual(a.geometry.normals)
  expect(copy.morph!.targets).toBe(targets)
  expect(b.morph!.weights).toBe(weights)
  const tilted = b.morph!.targets[0]!
  expect(tilted.positions!.slice(0, 3)).toEqual(new Float32Array([0, 0, 1]))
  for (let i = 0; i < b.geometry.positions.length; i += 3) {
    expect(tilted.normals![i]).toBeCloseTo(0)
    expect(tilted.normals![i + 1]).toBeCloseTo(-Math.SQRT1_2)
    expect(tilted.normals![i + 2]! + b.geometry.normals[i + 2]!).toBeCloseTo(Math.SQRT1_2)
  }
  expect(fixed.morph!.targets[0]!.positions).toBeUndefined()
  expect(fixed.geometry.positions[3]).toBe(1)
  expect(fixed.skin!.matrices[0]).toBe(-2)
  character.sample([{ clip: 0, time: 0.5 }])
  expect(weights).toEqual([0.5])
  expect(copy.morph!.weights).toEqual([0.25])
  expect(a.geometry.positions[3]).toBe(1)
  expect(a.skin!.matrices[1]).toBeCloseTo(Math.SQRT1_2)
  character.sample([])
  expect(weights).toEqual([0.75])
  const invalid = { ...body, targets: [{ POSITION: animation.samplers[0]!.output }] }
  await expect(loadGltfPbrCharacter({ ...doc, meshes: [{ primitives: [invalid] }, doc.meshes[1]] }, options)).rejects.toThrow(/morph attribute count/)
})

it('splits eight influences in expanded face order and retires shared geometry and texture views once', async () => {
  const { doc, options, calls } = fixture()
  const character = await loadGltfPbrCharacter(doc, options)
  const indexed = character.meshes[0]!
  const flat = character.meshes[1]!
  const repeated = character.meshes[6]!
  expect(calls).toEqual(['rig.bin', 'image'])
  expect(indexed.material).toMatchObject({ clearcoat: 0.75, metallic: 0.35 })
  expect(indexed.material).toBe(flat.material)
  expect(indexed.geometry.indices).toEqual(new Uint16Array([2, 0, 1, 1, 2, 0]))
  expect(indexed.skin!.joints).toEqual(new Float32Array([0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]))
  expect(indexed.skin!.weights[8]).toBe(1)
  expect(indexed.skin!.weights1).toBeUndefined()
  expect(flat.geometry.indices).toBeUndefined()
  expect(flat.geometry.positions.slice(0, 3)).toEqual(new Float32Array([0, 1, 0]))
  const skin = flat.skin!
  expect(skin.matrices).toBe(indexed.skin!.matrices)
  expect(skin.joints.filter((_, i) => !(i % 4))).toEqual(new Float32Array([1, 0, 1, 1, 1, 0]))
  expect(skin.joints1!.filter((_, i) => !(i % 4))).toEqual(new Float32Array([0, 1, 0, 0, 0, 1]))
  expect(skin.weights[0]).toBeCloseTo(64 / 255)
  expect(skin.weights1![0]).toBeCloseTo(191 / 255)
  expect(skin.weights1![12]).toBeCloseTo(55 / 255)
  expect(repeated.geometry).toBe(flat.geometry)
  expect(repeated.skin!.weights1).toBe(skin.weights1)
  const resources = new Set<unknown>(character.meshes.map(part => part.geometry))
  resources.add(flat.material.baseColorMap)
  flat.material.baseColorMap = undefined
  const retired: unknown[] = []
  character.release({ release: value => retired.push(value) })
  expect(new Set(retired)).toEqual(resources)
  expect(retired).toHaveLength(resources.size)
})

it('falls back per primitive, preserving eight-way expanded influences, shared resources and the original draw order', async () => {
  const { doc, options } = fixture()
  const actor = await loadAdaptiveGltfPbrCharacter(doc, { jointLimit: 2, influenceLimit: 4, morphLimit: 0 }, options)
  const indexed = actor.meshes[0]!
  const flat = actor.meshes[1]!
  const translated = actor.meshes[3]!
  const { geometry } = flat
  expect(actor.cpuMeshes).toBe(2)
  expect(indexed.skin!.matrices.length).toBe(32)
  expect(flat.skin).toBeUndefined()
  expect(actor.meshes[6]!.geometry).toBe(geometry)
  expect(geometry.positions[1]).toBeCloseTo(1)
  const camera = { position: [0, 0, 10], target: [0, 0, 0] } as const
  const lod = createGeometryLod([{ mesh: flat }, { mesh: translated }])
  expect(lod.query(camera, 300, 300)).toEqual([flat, translated])
  expect(actor.sample([{ clip: 0, time: 1, loop: false }])).toBe(actor.meshes)
  expect(geometry.positions[0]).toBeCloseTo((64 * 4 + 191 * 11) / 255)
  expect(geometry.positions[1]).toBeCloseTo((64 - 191 * 4) / 255)
  expect(lod.query(camera, 300, 300)).toEqual([])
  actor.sample([])
  expect(lod.query(camera, 300, 300)).toEqual([flat, translated])
  expect(geometry.positions[1]).toBeCloseTo(1)
  const resources = new Set<unknown>(actor.meshes.map(part => part.geometry))
  resources.add(flat.material.baseColorMap)
  flat.geometry = indexed.geometry
  const retired: unknown[] = []
  actor.release({ release: value => retired.push(value) })
  expect(new Set(retired)).toEqual(resources)
  expect(retired).toHaveLength(resources.size)
})

it('morphs in bind space before skinning and transforms normals and tangents through a mirrored parent basis', async () => {
  const { doc, options, POSITION } = fixture()
  const prop = doc.meshes[1]!.primitives[0]!
  const source = {
    ...doc,
    materials: [{ ...doc.materials[0], normalTexture: { index: 0 } }],
    meshes: [
      doc.meshes[0],
      { weights: [1], primitives: [{ ...prop, targets: [{ POSITION, NORMAL: POSITION }] }] },
    ],
  }
  const limits = { jointLimit: 2, influenceLimit: 8, morphLimit: 0 } as const
  const actor = await loadAdaptiveGltfPbrCharacter(source, limits, options)
  const propMesh = actor.meshes[2]!
  const mirror = actor.meshes[4]!
  expect(actor.cpuMeshes).toBe(3)
  expect(propMesh.skin).toBeUndefined()
  expect(propMesh.morph).toBeUndefined()
  expect(propMesh.geometry.positions[3]).toBeCloseTo(3)
  expect(propMesh.geometry.positions[4]).toBeCloseTo(2)
  expect(mirror.geometry.positions[3]).toBe(4)
  expect(mirror.geometry.normals[3]).toBeCloseTo(-1 / Math.sqrt(5))
  expect(mirror.geometry.normals[5]).toBeCloseTo(2 / Math.sqrt(5))
  expect(mirror.geometry.tangents!.slice(4, 8)).toEqual(new Float32Array([-2, 0, 0, -1]))
  const { positions, normals, tangents } = propMesh.geometry
  const version = mirror.geometry.dynamicVersion
  propMesh.position[0] = 9
  actor.sample([{ clip: 'turn', time: 1, loop: false }])
  expect(mirror.geometry.dynamicVersion).toBe(version)
  expect(propMesh.geometry.positions).toBe(positions)
  expect(propMesh.geometry.normals).toBe(normals)
  expect(propMesh.geometry.tangents).toBe(tangents)
  expect(positions[3]).toBeCloseTo(10)
  expect(positions[4]).toBeCloseTo(-1)
  expect(normals[3]).toBeCloseTo(-Math.SQRT1_2)
  expect(normals[5]).toBeCloseTo(Math.SQRT1_2)
  expect(propMesh.position[0]).toBe(9)
  const gpu = await loadAdaptiveGltfPbrCharacter(source, { ...limits, morphLimit: 1 }, options)
  expect(gpu.cpuMeshes).toBe(0)
  expect(gpu.meshes[2]!.morph!.weights).toEqual([1])
  expect(gpu.meshes[2]!.geometry.positions[3]).toBe(1)
})

it('uses the complete palette on CPU when joint capacity is short and keeps independent morph weights for instances', async () => {
  const { doc, options, POSITION } = fixture()
  const time = doc.animations[0]!.samplers[0]!.input
  const actor = await loadAdaptiveGltfPbrCharacter({
    ...doc,
    animations: [...doc.animations, {
      channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }],
      samplers: [{ input: time, output: time }],
    }],
    nodes: doc.nodes.map((node, i) => i === 0 ? { ...node, weights: [1] } : node),
    meshes: [
      { primitives: doc.meshes[0]!.primitives.map(p => ({ ...p, targets: [{ POSITION }] })) },
      doc.meshes[1],
    ],
  }, { jointLimit: 1, influenceLimit: 8, morphLimit: 1 }, options)
  expect(actor.cpuMeshes).toBe(4)
  const indexed = actor.meshes[0]!
  const copy = actor.meshes[5]!
  expect(indexed.geometry.indices).toBe(copy.geometry.indices)
  expect(indexed.geometry.uvs).toBe(copy.geometry.uvs)
  expect(indexed.geometry.positions[3]).toBeCloseTo(2)
  expect(copy.geometry.positions[3]).toBeCloseTo(1)
  actor.sample([{ clip: 1, time: 0.5 }])
  expect(indexed.geometry.positions[3]).toBeCloseTo(1.5)
  expect(copy.geometry.positions[3]).toBeCloseTo(1)
  actor.sample([{ clip: 0, time: 1, loop: false }])
  expect(indexed.geometry.positions[3]).toBeCloseTo(6)
  expect(copy.geometry.positions[3]).toBeCloseTo(5)
  expect(actor.meshes[1]!.geometry.positions[0]).toBeCloseTo((64 * 4 + 191 * 10) / 255)
  expect(actor.meshes[6]!.geometry.positions[0]).toBeCloseTo((64 * 4 + 191 * 11) / 255)
})

it('validates every skin using shared geometry and isolates failed loads from later attempts', async () => {
  const { doc, options } = fixture()
  const nodes = [...doc.nodes.slice(0, 6), { mesh: 0, skin: 1 }]
  const skins = [...doc.skins, { joints: [1] }]
  await expect(loadGltfPbrCharacter({ ...doc, nodes, skins }, options)).rejects.toThrow(/skin influence/)
  await expect(loadGltfPbrCharacter({ ...doc, skins: [{ joints: [1, 10] }] }, options)).rejects.toThrow(/joint outside scene/)
  await expect(loadGltfPbrCharacter(doc, {
    ...options,
    resolveImage() {
      throw new Error('image failed')
    },
  })).rejects.toThrow(/image failed/)
  const character = await loadGltfPbrCharacter({ ...doc, skins: [{ joints: [2, 1] }] }, options)
  expect(character.meshes[0]!.skin!.matrices[12]).toBeCloseTo(4)
  expect(character.meshes[0]!.material.baseColorMap).toMatchObject({ pixels: new Uint8Array([2, 4, 6, 255]) })
})
