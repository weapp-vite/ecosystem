import { Buffer } from 'node:buffer'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { encodeKtx2 } from '@wevu/pixijs/codecs'
import { optimizeModel } from '@wevu/pixijs/optimize-assets'

function ribbonModel() {
  const joints = Array.from({ length: 8 }, (_, i) => i + 1)
  const slices = 48
  const count = (slices + 1) * 2
  const values: number[] = []
  const accessors: { bufferView: number, componentType: number, type: string, count: number }[] = []
  const bufferViews: { buffer: number, byteOffset: number, byteLength: number }[] = []
  function attribute(array: Uint8Array | Float32Array, type: string, size: number) {
    const id = accessors.length
    bufferViews.push({ buffer: 0, byteOffset: values.length, byteLength: array.byteLength })
    accessors.push({ bufferView: id, type, count: array.length / size, componentType: array instanceof Uint8Array ? 5121 : 5126 })
    values.push(...new Uint8Array(array.buffer))
    return id
  }
  const triangles = new Uint8Array(6 * slices)
  const points = new Float32Array(count * 3)
  const uv = new Float32Array(count * 2)
  const indices = [new Uint8Array(4 * count), new Uint8Array(4 * count)]
  const weights = [new Float32Array(4 * count), new Float32Array(4 * count)]
  for (let i = 0; i < count; i++) {
    const u = (i >> 1) / slices
    uv[i * 2] = u
    uv[i * 2 + 1] = i % 2
    points[i * 3] = (u - 0.5) * 5.6
    points[i * 3 + 1] = (i % 2 ? 1 : -1) * (0.025 + 0.34 * Math.sin(u * Math.PI))
    for (let j = 0; j < 8; j++) {
      const at = 4 * i + j % 4
      indices[j >> 2]![at] = j
      weights[j >> 2]![at] = Math.exp(-1.4 * (7 * u - j) ** 2)
    }
    if (!(i % 2) && i < count - 2) {
      triangles.set([i, i + 2, i + 1, i + 1, i + 2, i + 3], 3 * i)
    }
  }
  const attributes = {
    POSITION: attribute(points, 'VEC3', 3),
    TEXCOORD_0: attribute(uv, 'VEC2', 2),
    JOINTS_0: attribute(indices[0]!, 'VEC4', 4),
    JOINTS_1: attribute(indices[1]!, 'VEC4', 4),
    WEIGHTS_0: attribute(weights[0]!, 'VEC4', 4),
    WEIGHTS_1: attribute(weights[1]!, 'VEC4', 4),
  }
  const input = attribute(new Float32Array([0, 1, 2, 3, 4]), 'SCALAR', 1)
  const samplers = joints.map((joint) => {
    const samples = new Float32Array(15)
    for (let i = 0; i <= 4; i++) {
      const angle = joint * 1.13 + i * Math.PI / 2
      samples[i * 3 + 1] = Math.sin(angle) * 1.26
      samples[i * 3 + 2] = Math.cos(angle) * 0.23
    }
    return { input, output: attribute(samples, 'VEC3', 3) }
  })
  const index = attribute(triangles, 'SCALAR', 1)
  const bytes = Uint8Array.from(values).buffer
  // 同一张有透光纹理的丝带被两个材质复用。
  const rgba = new Uint8Array(32 * 8 * 4)
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 32; x++) {
      const edge = y === 0 || y === 7
      const value = edge ? 255 : 215 + Math.round(40 * Math.sin(x * Math.PI / 4))
      rgba.set([value, value, value, edge ? 255 : 195], (y * 32 + x) * 4)
    }
  }
  const image = encodeKtx2({ width: 32, height: 8, rgba }, { format: 'bc3', srgb: true })
  const source = {
    asset: { version: '2.0' },
    buffers: [{ uri: 'ribbon.bin', byteLength: bytes.byteLength }],
    bufferViews,
    accessors,
    scenes: [{ nodes: [0, ...joints] }],
    nodes: [{ mesh: 0, skin: 0 }, ...joints.map(() => ({}))],
    skins: [{ joints }],
    images: [{ mimeType: 'image/ktx2', uri: `data:image/ktx2;base64,${Buffer.from(image).toString('base64')}` }],
    textures: [{ source: 0 }],
    materials: [[0.16, 0.92, 0.85, 0.64], [1, 0.58, 0.32, 0.58]].map(baseColorFactor => ({ alphaMode: 'BLEND', pbrMetallicRoughness: { baseColorFactor, baseColorTexture: { index: 0 } } })),
    meshes: [{ primitives: [0, 1].map(material => ({ material, attributes, indices: index })) }],
    animations: [{ samplers, channels: joints.map((node, sampler) => ({ sampler, target: { node, path: 'translation' } })) }],
  }
  return { source, bytes }
}

// 在 Node 生成示例资产，不把建模代码、文件系统或编码器带入小程序。
const dir = await mkdtemp(join(tmpdir(), 'wevu-ribbon-'))
try {
  const { source, bytes } = ribbonModel()
  const input = join(dir, 'ribbon.gltf')
  const output = join(dir, 'compressed.gltf')
  await writeFile(join(dir, 'ribbon.bin'), new Uint8Array(bytes))
  await writeFile(input, JSON.stringify(source))
  await optimizeModel(input, output)
  process.stdout.write(`${JSON.stringify(JSON.parse(await readFile(output, 'utf8')), null, 2)}\n`)
}
finally {
  await rm(dir, { recursive: true, force: true })
}
