import type { StudioMesh } from '../assets/mesh'
import type { DracoEncoderModule } from './module'
import { checkCounts } from '../assets/mesh'
import { checkIndices, withDracoResources } from './module'

/** 各属性按需量化，省略的属性保留原浮点精度。 */
export interface DracoEncodeOptions {
  /** 位置量化位数，1–30。 */
  positionBits?: number
  /** 法线八面体量化位数，2–30，解码后为单位向量。 */
  normalBits?: number
  /** UV 量化位数，1–30。 */
  uvBits?: number
}

/** 编码为顺序三角网格，保留索引顺序；attributes 为 glTF Draco 扩展使用的唯一 ID 映射。 */
export function encodeDracoMesh(mesh: StudioMesh, encoder: DracoEncoderModule, options: DracoEncodeOptions = {}) {
  const { positions, normals, uvs, indices } = mesh
  const vertices = positions.length / 3
  checkCounts(vertices, indices.length)
  if (!(indices instanceof Uint16Array || indices instanceof Uint32Array)) {
    throw new TypeError('Expected unsigned Draco indices')
  }
  checkIndices(indices, vertices)
  return withDracoResources(encoder, (own) => {
    const builder = own(new encoder.MeshBuilder())
    const target = own(new encoder.Mesh())
    if (!builder.AddFacesToMesh(target, indices.length / 3, indices)) {
      throw new Error('Failed to build Draco faces')
    }
    const attributes: Record<string, number> = {}
    function add(name: string, type: number, size: number, values: Float32Array) {
      if (!(values instanceof Float32Array) || values.length !== vertices * size || !values.every(Number.isFinite)) {
        throw new RangeError(`Invalid Draco ${name}`)
      }
      const id = builder.AddFloatAttributeToMesh(target, type, vertices, size, values)
      if (id < 0) {
        throw new Error(`Failed to build Draco ${name}`)
      }
      attributes[name] = id
    }
    add('POSITION', encoder.POSITION, 3, positions)
    if (normals !== undefined) {
      add('NORMAL', encoder.NORMAL, 3, normals)
    }
    if (uvs !== undefined) {
      add('TEXCOORD_0', encoder.TEX_COORD, 2, uvs)
    }
    // 普通 Encoder 会强制合并重复顶点，使 glTF 的 accessor.count 和原索引失效。
    const codec = own(new encoder.ExpertEncoder(target))
    codec.SetEncodingMethod(encoder.MESH_SEQUENTIAL_ENCODING)
    function quantize(id: number | undefined, bits: number | undefined, min: number) {
      if (bits === undefined) {
        return
      }
      if (!Number.isInteger(bits) || bits < min || bits > 30) {
        throw new RangeError(`Expected ${min}–30 Draco quantization bits`)
      }
      if (id !== undefined) {
        codec.SetAttributeQuantization(id, bits)
      }
    }
    quantize(attributes.POSITION, options.positionBits, 1)
    quantize(attributes.NORMAL, options.normalBits, 2)
    quantize(attributes.TEXCOORD_0, options.uvBits, 1)
    const data = own(new encoder.DracoInt8Array())
    const length = codec.EncodeToDracoBuffer(false, data)
    if (length <= 0 || length !== data.size()) {
      throw new Error('Failed to encode Draco mesh')
    }
    const bytes = new Uint8Array(length)
    for (let i = 0; i < length; i++) {
      bytes[i] = data.GetValue(i)
    }
    return { bytes, attributes }
  })
}
