import type { StudioMesh } from '../assets/mesh'
import type { DracoDecoderModule } from './module'
import { checkCounts } from '../assets/mesh'
import { checkIndices, withDracoResources } from './module'

export interface DecodedGeometry {
  values: Partial<Record<string, Float32Array>>
  indices: StudioMesh['indices']
}

interface Layout {
  vertices: number
  indices?: number
  indexLimit: number
  fields: { name: string, size: number, componentType: number, normalized?: boolean }[]
}

export function decodeGeometry(bytes: Uint8Array, module: DracoDecoderModule, attributes?: Record<string, number>, layout?: Layout): DecodedGeometry {
  if (!(bytes instanceof Uint8Array) || bytes.length < 11 || bytes.length > 0x7FFFFFFF
    || bytes[0] !== 68 || bytes[1] !== 82 || bytes[2] !== 65 || bytes[3] !== 67 || bytes[4] !== 79) {
    throw new TypeError('Invalid Draco header')
  }
  return withDracoResources(module, (own) => {
    const decoder = own(new module.Decoder())
    if (decoder.GetEncodedGeometryType(bytes) !== module.TRIANGULAR_MESH) {
      throw new TypeError('Expected a triangular Draco mesh')
    }
    const mesh = own(new module.Mesh())
    const status = decoder.DecodeArrayToMesh(bytes, bytes.length, mesh)
    if (!status.ok()) {
      throw new TypeError(`Invalid Draco mesh: ${status.error_msg()}`)
    }
    const vertices = mesh.num_points()
    const count = mesh.num_faces() * 3
    checkCounts(vertices, count)
    if (layout && (layout.vertices !== vertices || (layout.indices !== undefined && layout.indices !== count))) {
      throw new RangeError('Mismatched Draco accessor count')
    }
    const indexBytes = count * 4
    // 复用一块临时区；每次读取都重新取 HEAP 视图，避免 Wasm 扩容后视图失效。
    const width = layout?.fields.some(field => field.size === 4) ? 4 : 3
    const values: Record<string, Float32Array> = Object.create(null)
    const address = module._malloc(Math.max(vertices * width * 4, indexBytes))
    if (!address) {
      throw new RangeError('Cannot allocate Draco output')
    }
    function attribute(name: string, size: number, id: number, component = 5126, normalized = false) {
      if (id === undefined || (!attributes && id < 0)) {
        return
      }
      if (!Number.isInteger(id) || id < 0 || id > 0x7FFFFFFF) {
        throw new TypeError(`Invalid Draco ${name} ID`)
      }
      const attr = attributes ? decoder.GetAttributeByUniqueId(mesh, id) : decoder.GetAttribute(mesh, id)
      const type = component === 5121 ? module.DT_UINT8 : component === 5123 ? module.DT_UINT16 : module.DT_FLOAT32
      if (!attr.ptr || attr.num_components() !== size || (layout && (attr.data_type() !== type || (!normalized && attr.normalized())))) {
        throw new TypeError(`Invalid Draco ${name} attribute`)
      }
      const length = vertices * size
      if (!decoder.GetAttributeDataArrayForAllPoints(mesh, attr, module.DT_FLOAT32, length * 4, address)) {
        throw new TypeError(`Cannot read Draco ${name}`)
      }
      const data = module.HEAPF32.slice(address / 4, address / 4 + length)
      // Draco 已为标记 normalized 的整数完成浮点转换；关节编号始终保留整数。
      const divisor = !normalized || attr.normalized() ? 1 : component === 5121 ? 255 : 65535
      for (let i = 0; i < length; i++) {
        if (!Number.isFinite(data[i])) {
          throw new RangeError(`Non-finite Draco ${name}`)
        }
        if (divisor !== 1) {
          data[i] /= divisor
        }
      }
      values[name] = data
    }
    try {
      // 在收窄前校验原索引。Draco 的 UInt16 接口还会拒绝恰好 65536 个顶点的网格。
      if (!decoder.GetTrianglesUInt32Array(mesh, indexBytes, address)) {
        throw new TypeError('Cannot read Draco indices')
      }
      const native = module.HEAPU32.subarray(address / 4, address / 4 + count)
      checkIndices(native, layout ? Math.min(layout.indexLimit, vertices) : vertices)
      const indices = vertices <= 65536 ? new Uint16Array(native) : native.slice()
      if (layout && attributes) {
        for (const field of layout.fields) {
          attribute(field.name, field.size, attributes[field.name], field.componentType, field.normalized)
        }
      }
      else {
        attribute('POSITION', 3, attributes ? attributes.POSITION : decoder.GetAttributeId(mesh, module.POSITION))
        attribute('NORMAL', 3, attributes ? attributes.NORMAL : decoder.GetAttributeId(mesh, module.NORMAL))
        attribute('TEXCOORD_0', 2, attributes ? attributes.TEXCOORD_0 : decoder.GetAttributeId(mesh, module.TEX_COORD))
      }
      return { values, indices }
    }
    finally {
      module._free(address)
    }
  })
}

/** 解码三角形 .drc；不传映射时按语义查找，传入时只读取指定的唯一属性 ID。 */
export function decodeDracoMesh(bytes: Uint8Array, decoder: DracoDecoderModule, attributes?: Record<string, number>): StudioMesh {
  const { values: { POSITION: positions, NORMAL: normals, TEXCOORD_0: uvs }, indices } = decodeGeometry(bytes, decoder, attributes)
  if (!positions) {
    throw new TypeError('Missing Draco POSITION')
  }
  return { positions, normals, uvs, indices }
}
