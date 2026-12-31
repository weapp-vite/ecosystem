import type { StudioMesh } from '../assets/mesh'

interface Mesh {
  num_points: () => number
  num_faces: () => number
}

interface Attribute {
  ptr: number
  num_components: () => number
  data_type: () => number
  normalized: () => boolean
}

interface DracoModule {
  POSITION: number
  NORMAL: number
  TEX_COORD: number
  Mesh: new () => Mesh
  destroy: (resource: object) => void
}

/** 由 Google draco3d 的 createDecoderModule 异步初始化，模块可跨网格复用。 */
export interface DracoDecoderModule extends DracoModule {
  TRIANGULAR_MESH: number
  DT_FLOAT32: number
  DT_UINT8: number
  DT_UINT16: number
  HEAPF32: Float32Array
  HEAPU32: Uint32Array
  _malloc: (bytes: number) => number
  _free: (address: number) => void
  Decoder: new () => {
    GetEncodedGeometryType: (bytes: Uint8Array) => number
    DecodeArrayToMesh: (bytes: Uint8Array, length: number, mesh: Mesh) => { ok: () => boolean, error_msg: () => string }
    GetAttributeId: (mesh: Mesh, type: number) => number
    GetAttribute: (mesh: Mesh, index: number) => Attribute
    GetAttributeByUniqueId: (mesh: Mesh, id: number) => Attribute
    GetAttributeDataArrayForAllPoints: (mesh: Mesh, attribute: Attribute, type: number, bytes: number, address: number) => boolean
    GetTrianglesUInt32Array: (mesh: Mesh, bytes: number, address: number) => boolean
  }
}

interface EncodedData {
  size: () => number
  GetValue: (index: number) => number
}

/** 由 Google draco3d 的 createEncoderModule 异步初始化，仅编码时需要。 */
export interface DracoEncoderModule extends DracoModule {
  MESH_SEQUENTIAL_ENCODING: number
  MeshBuilder: new () => {
    AddFacesToMesh: (mesh: Mesh, faces: number, indices: StudioMesh['indices']) => boolean
    AddFloatAttributeToMesh: (mesh: Mesh, type: number, vertices: number, components: number, values: Float32Array) => number
  }
  ExpertEncoder: new (mesh: Mesh) => {
    SetEncodingMethod: (method: number) => void
    SetAttributeQuantization: (attributeId: number, bits: number) => void
    EncodeToDracoBuffer: (deduplicate: boolean, data: EncodedData) => number
  }
  DracoInt8Array: new () => EncodedData
}

// 仅登记由 JS 构造的对象。状态和属性分别借自 Decoder 和 Mesh，不能二次销毁。
export function withDracoResources<T>(module: DracoModule, run: (own: <R extends object>(resource: R) => R) => T): T {
  const owned: object[] = []
  try {
    return run((resource) => {
      owned.push(resource)
      return resource
    })
  }
  finally {
    for (let i = owned.length - 1; i >= 0; i--) {
      module.destroy(owned[i])
    }
  }
}

export function checkIndices(indices: StudioMesh['indices'], vertices: number) {
  for (let i = 0; i < indices.length; i++) {
    if (indices[i] >= vertices) {
      throw new RangeError('Draco mesh index out of range')
    }
  }
}
