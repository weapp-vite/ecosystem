import { describe, expect, it } from 'vitest'
import { withKtx2Gltf } from '../studio/compressedGltf'
import { encodeKtx2 } from '../studio/ktx2'
import { loadGltfPbrScene } from './gltfPbr'

function fixture() {
  const data = new Float32Array(36)
  data.set([0, 0, 0, 1, 0, 0, 0, 1, 0])
  data.set([0, 0, 1, 0, 0, 1, 0, 0, 1], 9)
  data.set([0, 0, 1, 0, 0, 1], 18)
  data.set([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1], 24)
  const gltf = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: data.byteLength, uri: 'part.bin' }],
    bufferViews: [{ buffer: 0, byteLength: data.byteLength }],
    accessors: ['VEC3', 'VEC3', 'VEC2', 'VEC4'].map((type, i) => ({
      bufferView: 0,
      type,
      componentType: 5126,
      count: 3,
      byteOffset: [0, 36, 72, 96][i],
    })),
    scenes: [{ nodes: [0] }],
    nodes: [
      { scale: [-2, 3, 1], translation: [7, 0, 0], children: [1, 2] },
      { mesh: 0, translation: [2, 0, 0] },
      { mesh: 0, translation: [0, 1, 0] },
    ],
    meshes: [{ primitives: [{ material: 0, attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, TANGENT: 3 } }] }],
    materials: [{
      pbrMetallicRoughness: {
        baseColorFactor: [0.25, 0.5, 0.75, 1],
        baseColorTexture: { index: 0 },
        metallicRoughnessTexture: { index: 1 },
        metallicFactor: 0,
        roughnessFactor: 0.8,
      },
      normalTexture: { index: 2, scale: 0.7 },
    }],
    textures: [{ source: 0 }, { source: 1 }, { source: 1 }],
    images: [{ uri: 'albedo.png' }, { uri: 'shared.png' }],
  }
  const images = [240, 168].map(g => ({ width: 1, height: 1, pixels: new Uint8Array([11, g, 222, 255]) }))
  const options = { resolveBuffer: () => data.buffer, resolveImage: (_: unknown, i: number) => images[i]! }
  return { data, gltf, images, options }
}

describe('glTF metallic-roughness scene', () => {
  it('preserves mirrored tangent space, distinct placements and one owned source per shared texture', async () => {
    const { gltf, images, options } = fixture()
    const urls: string[] = []
    const scene = await loadGltfPbrScene({
      ...gltf,
      materials: [{
        ...gltf.materials[0],
        emissiveFactor: [0, 0.25, 1],
        emissiveTexture: { index: 0 },
        occlusionTexture: { index: 1, strength: 0.4 },
      }],
    }, {
      ...options,
      async resolveImage(source, i) {
        if ('uri' in source) {
          urls.push(source.uri)
        }
        return images[i]!
      },
    })
    const a = scene.meshes[0]!
    const b = scene.meshes[1]!
    expect(a.position).toEqual([3, 0, 0])
    expect(b.position).toEqual([7, 3, 0])
    expect([...a.geometry.indices!]).toEqual([0, 2, 1])
    expect(a.geometry.positions[3]).toBe(-2)
    expect(a.geometry.positions[7]).toBe(3)
    expect(a.geometry.normals[2]).toBe(1)
    expect(a.geometry.tangents![0]).toBe(-1)
    expect(a.geometry.tangents![3]).toBe(-1)
    expect(a.geometry).toBe(b.geometry)
    expect(a.material).toBe(b.material)
    expect(a.material).toMatchObject({ baseColor: [0.25, 0.5, 0.75], metallic: 0, roughness: 0.8, normalScale: 0.7 })
    const { baseColorMap, metallicRoughnessMap, normalMap } = a.material
    expect(baseColorMap).toMatchObject({ ...images[0], sampler: { wrapS: 10497, wrapT: 10497, minFilter: 9987, magFilter: 9729 } })
    expect(metallicRoughnessMap && 'pixels' in metallicRoughnessMap && metallicRoughnessMap.pixels).toBe(images[1]!.pixels)
    expect(normalMap).toBe(metallicRoughnessMap)
    expect(a.material).toMatchObject({ emissive: [0, 0.25, 1], occlusionStrength: 0.4 })
    expect(a.material.emissiveMap).toBe(baseColorMap)
    expect(a.material.occlusionMap).toBe(metallicRoughnessMap)
    expect(urls).toEqual(['albedo.png', 'shared.png'])
    a.material.normalMap = undefined
    const retired: unknown[] = []
    scene.release({ release: value => retired.push(value) })
    expect(retired).toHaveLength(3)
    expect(new Set(retired)).toEqual(new Set([a.geometry, baseColorMap, normalMap]))
  })

  it('keeps indexed RGBA and expands interleaved RGB in mirrored face order without baking material alpha', async () => {
    const { data, gltf, options } = fixture()
    new Uint8Array(data.buffer, 96, 12).set([255, 0, 0, 64, 0, 255, 0, 128, 0, 0, 255, 255])
    new Uint16Array(data.buffer, 108, 12).set([0, 65535, 0, 77, 32768, 0, 0, 77, 0, 0, 65535, 77])
    const scene = await loadGltfPbrScene({
      ...gltf,
      bufferViews: [...gltf.bufferViews, { buffer: 0, byteOffset: 108, byteLength: 24, byteStride: 8 }],
      accessors: [
        ...gltf.accessors,
        { bufferView: 0, byteOffset: 96, type: 'VEC4', componentType: 5121, normalized: true, count: 3 },
        { bufferView: 1, type: 'VEC3', componentType: 5123, normalized: true, count: 3 },
      ],
      meshes: [{ primitives: [
        { attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 4 }, material: 0 },
        { attributes: { POSITION: 0, COLOR_0: 5 }, material: 0 },
      ] }],
      materials: [{ alphaMode: 'MASK', pbrMetallicRoughness: { baseColorFactor: [0.5, 1, 1, 0.75] } }],
    }, options)
    const indexed = scene.meshes[0]!
    const flat = scene.meshes[1]!
    expect(indexed.geometry.indices).toEqual(new Uint16Array([0, 2, 1]))
    expect(indexed.geometry.colors).toEqual(new Float32Array([1, 0, 0, 64 / 255, 0, 1, 0, 128 / 255, 0, 0, 1, 1]))
    expect(flat.geometry.colors).toEqual(new Float32Array([0, 1, 0, 0, 0, 1, 32768 / 65535, 0, 0]))
    expect(flat.material).toBe(indexed.material)
    expect(flat.material).toMatchObject({ baseColor: [0.5, 1, 1], opacity: 0.75 })
  })

  it('preserves floating-point vertex alpha but rejects mismatched, unnormalized and out-of-range colors', async () => {
    const { data, gltf, options } = fixture()
    const source = {
      ...gltf,
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 3 }, material: 0 }] }],
      materials: [{ alphaMode: 'BLEND' }],
    }
    data[27] = 0.25
    const result = await loadGltfPbrScene(source, options)
    expect(result.meshes[0]!.geometry.colors).toEqual(data.subarray(24))
    const accessor = source.accessors[3]!
    accessor.count = 2
    await expect(loadGltfPbrScene(source, options)).rejects.toThrow(/color count/)
    accessor.count = 3
    accessor.componentType = 5121
    await expect(loadGltfPbrScene(source, options)).rejects.toThrow(/component type/)
    const accessors = [...source.accessors.slice(0, 3), { ...accessor, normalized: 'false' }]
    await expect(loadGltfPbrScene({ ...source, accessors }, options)).rejects.toThrow(/color accessor/)
    accessor.componentType = 5126
    data[27] = 1.1
    await expect(loadGltfPbrScene(source, options)).rejects.toThrow(/vertex color/)
  })

  it('shares identical sampler views, not conflicting ones, without copying or modifying host pixels', async () => {
    const { gltf, images, options } = fixture()
    const host = Object.freeze(images[0]!)
    let calls = 0
    const scene = await loadGltfPbrScene({
      ...gltf,
      textures: [{ source: 0 }, { source: 0, sampler: 0 }, { source: 0, sampler: 1 }],
      samplers: [{ wrapS: 10497, minFilter: 9987 }, { wrapS: 33648, wrapT: 33071, minFilter: 9984, magFilter: 9728 }],
    }, {
      ...options,
      resolveImage() {
        calls++
        return host
      },
    })
    const { baseColorMap, metallicRoughnessMap, normalMap } = scene.meshes[0]!.material
    expect(calls).toBe(1)
    expect(baseColorMap).toBe(metallicRoughnessMap)
    expect(baseColorMap).not.toBe(normalMap)
    expect(baseColorMap).toMatchObject({ sampler: { wrapS: 10497, wrapT: 10497, magFilter: 9729, minFilter: 9987 } })
    expect(normalMap).toMatchObject({ sampler: { wrapS: 33648, wrapT: 33071, minFilter: 9984, magFilter: 9728 } })
    for (const map of [baseColorMap, normalMap]) {
      expect(map && 'pixels' in map && map.pixels).toBe(host.pixels)
    }
    const retired: unknown[] = []
    scene.release({ release: value => retired.push(value) })
    expect(retired).toHaveLength(3)
    expect(retired).toContain(baseColorMap)
    expect(retired).toContain(normalMap)
  })

  it('owns separate emissive and occlusion sampler views and keeps zero strength distinct from default', async () => {
    const { gltf, options } = fixture()
    const primitive = gltf.meshes[0]!.primitives[0]!
    const scene = await loadGltfPbrScene({
      ...gltf,
      meshes: [{ primitives: [primitive, { ...primitive, material: 1 }] }],
      materials: [
        { emissiveTexture: { index: 0 }, occlusionTexture: { index: 1 } },
        { occlusionTexture: { index: 1, strength: 0 } },
      ],
      textures: [{ source: 0 }, { source: 0, sampler: 0 }],
      samplers: [{ minFilter: 9728 }],
    }, options)
    const { emissiveMap, occlusionMap, occlusionStrength } = scene.meshes[0]!.material
    expect(emissiveMap).toMatchObject({ sampler: { minFilter: 9987 } })
    expect(occlusionMap).toMatchObject({ sampler: { minFilter: 9728 } })
    expect(occlusionStrength).toBe(1)
    expect(scene.meshes[1]!.material.occlusionStrength).toBe(0)
    scene.meshes[0]!.material.emissiveMap = undefined
    const retired: unknown[] = []
    scene.release({ release: value => retired.push(value) })
    expect(retired).toContain(emissiveMap)
    expect(retired).toContain(occlusionMap)
  })

  it('rejects dangling sampler indices and illegal wrap or filter enums', async () => {
    const { gltf, options } = fixture()
    const source = { ...gltf, textures: [{ source: 0, sampler: 0 }] }
    await expect(loadGltfPbrScene(source, options)).rejects.toThrow(/sampler/)
    for (const sampler of [{ wrapS: 0 }, { wrapT: 9728 }, { magFilter: 9987 }, { minFilter: 9985.5 }]) {
      await expect(loadGltfPbrScene({ ...source, samplers: [sampler] }, options)).rejects.toThrow(/sampler/)
    }
  })

  it('applies the inverse transpose of a sheared parent and generates missing flat normals', async () => {
    const { gltf, options, data } = fixture()
    const nodes = [{ matrix: [1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1], mesh: 0 }]
    data.set([1, 0, 0, 1, 0, 0, 1, 0, 0], 9)
    const source = { ...gltf, nodes }
    const result = await loadGltfPbrScene(source, options)
    const { normals } = result.meshes[0]!.geometry
    expect(normals[0]).toBeCloseTo(Math.SQRT1_2)
    expect(normals[2]).toBeCloseTo(-Math.SQRT1_2)
    const simple = await loadGltfPbrScene({ ...source, meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] }, options)
    expect(simple.meshes[0]!.material).toMatchObject({ metallic: 1, roughness: 1 })
    expect(simple.meshes[0]!.geometry.normals[2]).toBe(1)
  })

  it('resolves a GLB image as its own byte range, not the whole geometry buffer', async () => {
    const { gltf, data, images } = fixture()
    const image = new Uint8Array([0x89, 0x50, 0x4E, 0x47])
    const binLength = data.byteLength + image.byteLength
    const json = new TextEncoder().encode(JSON.stringify({
      ...gltf,
      buffers: [{ byteLength: binLength }],
      bufferViews: [...gltf.bufferViews, { buffer: 0, byteOffset: data.byteLength, byteLength: image.length }],
      images: [{ mimeType: 'image/png', bufferView: 1 }],
      materials: [{ normalTexture: { index: 0 } }],
    }))
    const jsonLength = (json.length + 3) & ~3
    const buffer = new ArrayBuffer(28 + jsonLength + binLength)
    const header = new DataView(buffer)
    const bytes = new Uint8Array(buffer)
    for (const [i, value] of [0x46546C67, 2, buffer.byteLength, jsonLength, 0x4E4F534A].entries()) {
      header.setUint32(i * 4, value, true)
    }
    bytes.fill(32, 20, 20 + jsonLength)
    bytes.set(json, 20)
    header.setUint32(20 + jsonLength, binLength, true)
    header.setUint32(24 + jsonLength, 0x004E4942, true)
    bytes.set(new Uint8Array(data.buffer), 28 + jsonLength)
    bytes.set(image, buffer.byteLength - image.length)
    const result = await loadGltfPbrScene(buffer, {
      resolveImage(source) {
        expect(source).toEqual({ bytes: image, mimeType: 'image/png' })
        return images[0]!
      },
    })
    expect(result.meshes[0]!.material.normalMap).toMatchObject(images[0]!)
  })

  it('keeps packed KTX2 channels in one linear image without a second host decode', async () => {
    const { gltf, options } = fixture()
    const rgba = new Uint8Array([9, 123, 246, 255])
    const source = withKtx2Gltf({
      ...gltf,
      textures: gltf.textures.map((_, i) => ({ sampler: i === 2 ? 0 : undefined, extensions: { KHR_texture_basisu: { source: 0 } } })),
      samplers: [{ minFilter: 9728 }],
      images: [{ uri: 'shared.ktx2', mimeType: 'image/ktx2' }],
    }, { resolveImage: () => encodeKtx2({ width: 1, height: 1, rgba }) })
    const scene = await loadGltfPbrScene(source, { resolveBuffer: options.resolveBuffer })
    const mat = scene.meshes[0]!.material
    expect(mat.baseColorMap).toBe(mat.metallicRoughnessMap)
    expect(mat.normalMap).toMatchObject({ pixels: rgba, sampler: { wrapS: 10497, minFilter: 9728 } })
    const base = mat.baseColorMap
    const normal = mat.normalMap
    expect(base && 'pixels' in base && base.pixels).toBe(normal && 'pixels' in normal && normal.pixels)
    expect(base).not.toBe(normal)
  })

  it('charges every distinct index allocation but reuses translated geometry', async () => {
    const { gltf, data } = fixture()
    const size = 60000
    const bytes = new Uint8Array(data.byteLength + size)
    bytes.set(new Uint8Array(data.buffer))
    for (let i = 0; i < size; i++) {
      bytes[data.byteLength + i] = i % 3
    }
    const nodes = Array.from({ length: 101 }, (_, i) => ({ mesh: 0, translation: [i, 0, 0], scale: [1, 1, 1] }))
    const source = {
      ...gltf,
      buffers: [{ uri: 'shape.bin', byteLength: bytes.length }],
      bufferViews: [{ buffer: 0, byteLength: bytes.length }],
      accessors: [...gltf.accessors, { type: 'SCALAR', componentType: 5121, bufferView: 0, byteOffset: data.byteLength, count: size }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 4 }] }],
      scenes: [{ nodes: nodes.map((_, i) => i) }],
      nodes,
    }
    const options = { resolveBuffer: () => bytes.buffer }
    const scene = await loadGltfPbrScene(source, options)
    expect(scene.meshes[100]!.geometry).toBe(scene.meshes[0]!.geometry)
    nodes.forEach((node, i) => {
      node.scale[0] = i + 1
    })
    await expect(loadGltfPbrScene(source, options)).rejects.toThrow(/geometry budget/)
  })

  it('keeps material-specific alpha on a shared image and preserves zero cutoff', async () => {
    const { gltf, images, options } = fixture()
    const material = gltf.materials[0]!
    material.pbrMetallicRoughness.baseColorFactor[3] = 0.4
    const mesh = gltf.meshes[0]!.primitives[0]!
    const scene = await loadGltfPbrScene({
      ...gltf,
      materials: [material, { ...material, alphaMode: 'BLEND' }, { ...material, alphaMode: 'MASK', alphaCutoff: 0 }],
      meshes: [{ primitives: [mesh, { ...mesh, material: 1 }, { ...mesh, material: 2 }] }],
    }, options)
    expect(scene.meshes[0]!.material.opacity).toBeUndefined()
    expect(scene.meshes[1]!.material).toMatchObject({ alphaMode: 'BLEND', opacity: 0.4 })
    expect(scene.meshes[2]!.material).toMatchObject({ alphaMode: 'MASK', opacity: 0.4, alphaCutoff: 0 })
    expect(scene.meshes[2]!.material.baseColorMap).toMatchObject(images[0]!)
    expect(scene.meshes[2]!.material.baseColorMap).toBe(scene.meshes[1]!.material.baseColorMap)
  })

  it('loads required clearcoat channels with shared sampler views and independent normal scale', async () => {
    const { gltf, options } = fixture()
    function load(coat: unknown, required = true) {
      return loadGltfPbrScene({
        ...gltf,
        extensionsRequired: required ? ['KHR_materials_clearcoat'] : [],
        materials: [{ extensions: { KHR_materials_clearcoat: coat } }],
      }, options)
    }
    const defaults = await load({})
    expect(defaults.meshes[0]!.material).toMatchObject({ clearcoat: 0, clearcoatRoughness: 0 })
    const factors = { clearcoatFactor: 0.9, clearcoatRoughnessFactor: 0.15 }
    const optional = await load({ ...factors, clearcoatTexture: { index: 0 } }, false)
    expect(optional.meshes[0]!.material).toMatchObject({ clearcoat: 0.9, clearcoatRoughness: 0.15 })
    const mapped = await load({
      ...factors,
      clearcoatTexture: { index: 0 },
      clearcoatRoughnessTexture: { index: 1 },
      clearcoatNormalTexture: { index: 2, scale: 0.3 },
    })
    const material = mapped.meshes[0]!.material
    expect(material.clearcoatMap).toMatchObject({ pixels: new Uint8Array([11, 240, 222, 255]) })
    expect(material.clearcoatRoughnessMap).toMatchObject({ pixels: new Uint8Array([11, 168, 222, 255]) })
    expect(material.clearcoatNormalMap).toBe(material.clearcoatRoughnessMap)
    expect(material.clearcoatNormalScale).toBe(0.3)
    await expect(load({ clearcoatNormalTexture: { index: 2, scale: NaN } })).rejects.toThrow(/clearcoat normal scale/)
    for (const name of ['clearcoatTexture', 'clearcoatRoughnessTexture', 'clearcoatNormalTexture']) {
      await expect(load({ ...factors, [name]: { index: 0, texCoord: 1 } })).rejects.toThrow(/coordinates/)
    }
    for (const invalid of [null, { clearcoatFactor: -1 }, { clearcoatRoughnessFactor: 1.01 }, { clearcoatRoughnessFactor: null }]) {
      await expect(load(invalid)).rejects.toThrow(/clearcoat/)
    }
  })

  it('rejects invalid alpha, maps, factors, UV bindings and malformed directions', async () => {
    const { data, gltf, options } = fixture()
    const material = gltf.materials[0]!
    await expect(loadGltfPbrScene({ ...gltf, materials: [{ ...material, alphaMode: 'ADD' }] }, options)).rejects.toThrow(/alpha mode/)
    await expect(loadGltfPbrScene({ ...gltf, materials: [{ ...material, alphaMode: 'MASK', alphaCutoff: -1 }] }, options)).rejects.toThrow(/alpha cutoff/)
    await expect(loadGltfPbrScene(gltf, { ...options, resolveImage: () => ({ width: 1, height: 1, pixels: new Uint8Array(3) }) })).rejects.toThrow(/RGBA8/)
    for (const field of ['normalTexture', 'emissiveTexture', 'occlusionTexture']) {
      const invalid = { ...material, [field]: { index: 0, texCoord: 1 } }
      await expect(loadGltfPbrScene({ ...gltf, materials: [invalid] }, options)).rejects.toThrow(/coordinates/)
      const meshes = [{ primitives: [{ material: 0, attributes: { POSITION: 0 } }] }]
      await expect(loadGltfPbrScene({ ...gltf, meshes, materials: [{ [field]: { index: 0 } }] }, options)).rejects.toThrow(/UVs/)
    }
    for (const emissiveFactor of [[1, 0], [1, 1, 1, 1], [1, -0.1, 1], [0, 0, 1.1], [NaN, 0, 0], null]) {
      await expect(loadGltfPbrScene({ ...gltf, materials: [{ emissiveFactor }] }, options)).rejects.toThrow(/emissive factor/)
    }
    for (const strength of [-1, 1.01, NaN, null]) {
      await expect(loadGltfPbrScene({ ...gltf, materials: [{ occlusionTexture: { index: 0, strength } }] }, options)).rejects.toThrow(/occlusion strength/)
    }
    await expect(loadGltfPbrScene({ ...gltf, materials: [{ pbrMetallicRoughness: { roughnessFactor: 1.1 } }] }, options)).rejects.toThrow(/factors/)
    await expect(loadGltfPbrScene({ ...gltf, meshes: [{ primitives: [{ material: 0, attributes: { POSITION: 0 } }] }] }, options)).rejects.toThrow(/UVs/)
    data[27] = 0
    await expect(loadGltfPbrScene(gltf, options)).rejects.toThrow(/handedness/)
  })
})
