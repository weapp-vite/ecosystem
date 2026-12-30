import type { GltfAccessor, GltfInput, GltfMeshOptions } from '../../3d/gltf'
import { openGltf } from '../../3d/gltf'

/** 单个三角网格，位置和法线为 XYZ，UV 可超出 [0, 1]，每三个索引组成一个三角形。 */
export interface StudioMesh {
  positions: Float32Array
  normals?: Float32Array
  uvs?: Float32Array
  indices: Uint16Array | Uint32Array
}

export function checkCounts(vertices: number, indices: number) {
  if (!Number.isInteger(vertices) || vertices < 1 || vertices > 1_000_000 || indices < 3 || indices > 6_000_000 || indices % 3 !== 0) {
    throw new RangeError('Invalid mesh vertex or triangle count')
  }
}

export function readStudioAttribute(input: GltfAccessor, vertices: number, size: number) {
  if (input.count !== vertices) {
    throw new RangeError('Mismatched glTF attribute count')
  }
  const values = new Float32Array(vertices * size)
  for (let i = 0; i < vertices; i++) {
    for (let c = 0; c < size; c++) {
      values[i * size + c] = input.read(i, c)
    }
  }
  return values
}

export function readIndexedPrimitive({ doc, accessor }: GltfInput, options: GltfMeshOptions): StudioMesh {
  const primitive = doc.meshes?.[options.mesh ?? 0]?.primitives?.[options.primitive ?? 0]
  if (!primitive || (primitive.mode ?? 4) !== 4) {
    throw new TypeError('Expected a glTF triangle primitive')
  }
  const { POSITION, NORMAL, TEXCOORD_0 } = primitive.attributes
  const position = accessor(POSITION, 'VEC3')
  const index = primitive.indices === undefined ? undefined : accessor(primitive.indices, 'SCALAR')
  const vertices = position.count
  const count = index?.count ?? vertices
  checkCounts(vertices, count)
  const indices = vertices <= 65536 ? new Uint16Array(count) : new Uint32Array(count)
  for (let i = 0; i < count; i++) {
    const value = index ? index.read(i) : i
    if (value >= vertices) {
      throw new RangeError('Invalid glTF index')
    }
    indices[i] = value
  }
  return {
    positions: readStudioAttribute(position, vertices, 3),
    normals: NORMAL === undefined ? undefined : readStudioAttribute(accessor(NORMAL, 'VEC3'), vertices, 3),
    uvs: TEXCOORD_0 === undefined ? undefined : readStudioAttribute(accessor(TEXCOORD_0, 'VEC2'), vertices, 2),
    indices,
  }
}

/** 读取 glTF 2.0 / GLB 的局部三角图元用于打包。保留共享顶点，不展开材质、蒙皮或节点变换。 */
export function readStudioGltfMesh(source: unknown, options: Pick<GltfMeshOptions, 'mesh' | 'primitive' | 'resolveBuffer'> = {}): StudioMesh {
  return readIndexedPrimitive(openGltf(source, options), options)
}

// 每个轴：float32 最小值和最大值，随后为该轴连续的 UNORM16 样本。
export function writeAttribute(view: DataView, offset: number, values: Float32Array, size: number) {
  for (let c = 0; c < size; c++) {
    let lo = Infinity
    let hi = -Infinity
    for (let i = c; i < values.length; i += size) {
      lo = Math.min(lo, values[i])
      hi = Math.max(hi, values[i])
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
      throw new RangeError('Non-finite vertex attribute')
    }
    view.setFloat32(offset, lo, true)
    view.setFloat32(offset + 4, hi, true)
    offset += 8
    const scale = lo === hi ? 0 : 65535 / (hi - lo)
    for (let i = c; i < values.length; i += size) {
      view.setUint16(offset, Math.round((values[i] - lo) * scale), true)
      offset += 2
    }
  }
  return offset
}

export function readAttribute(view: DataView, offset: number, values: Float32Array, size: number) {
  for (let c = 0; c < size; c++) {
    const lo = view.getFloat32(offset, true)
    const hi = view.getFloat32(offset + 4, true)
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) {
      throw new RangeError('Invalid vertex bounds')
    }
    offset += 8
    const step = (hi - lo) / 65535
    for (let i = c; i < values.length; i += size) {
      const sample = view.getUint16(offset, true)
      values[i] = sample === 65535 ? hi : lo + sample * step
      offset += 2
    }
  }
  return offset
}

// 八面体映射将法线方向折叠到正方形，两个 SNORM16 足以覆盖两个半球。
export function writeNormals(view: DataView, offset: number, normals: Float32Array) {
  for (let i = 0; i < normals.length; i += 3) {
    const x = normals[i]
    const y = normals[i + 1]
    const z = normals[i + 2]
    const length = Math.abs(x) + Math.abs(y) + Math.abs(z)
    if (!Number.isFinite(length) || length === 0) {
      throw new RangeError('Invalid normal direction')
    }
    const u = z >= 0 ? x / length : (1 - Math.abs(y) / length) * (x < 0 ? -1 : 1)
    const v = z >= 0 ? y / length : (1 - Math.abs(x) / length) * (y < 0 ? -1 : 1)
    view.setInt16(offset, Math.round(u * 32767), true)
    view.setInt16(offset + 2, Math.round(v * 32767), true)
    offset += 4
  }
  return offset
}

export function readNormals(view: DataView, offset: number, normals: Float32Array) {
  for (let i = 0; i < normals.length; i += 3) {
    const u = view.getInt16(offset, true) / 32767
    const v = view.getInt16(offset + 2, true) / 32767
    if (u < -1 || v < -1) {
      throw new RangeError('Invalid normal encoding')
    }
    const z = 1 - Math.abs(u) - Math.abs(v)
    const x = z >= 0 ? u : (1 - Math.abs(v)) * (u < 0 ? -1 : 1)
    const y = z >= 0 ? v : (1 - Math.abs(u)) * (v < 0 ? -1 : 1)
    const length = Math.sqrt(x * x + y * y + z * z)
    normals[i] = x / length
    normals[i + 1] = y / length
    normals[i + 2] = z / length
    offset += 4
  }
  return offset
}

// ZigZag + LEB128；一百万顶点以内，任意两个索引之差至多占三个字节。
export function indexBytes(indices: StudioMesh['indices'], vertices: number) {
  let previous = 0
  let bytes = 0
  for (let i = 0; i < indices.length; i++) {
    const value = indices[i]
    if (value >= vertices) {
      throw new RangeError('Mesh index out of range')
    }
    const delta = value - previous
    const code = (delta << 1) ^ (delta >> 31)
    bytes += code < 128 ? 1 : code < 16384 ? 2 : 3
    previous = value
  }
  return bytes
}

export function writeIndices(bytes: Uint8Array, offset: number, indices: StudioMesh['indices'], fixed: boolean) {
  let previous = 0
  for (let i = 0; i < indices.length; i++) {
    const value = indices[i]
    if (fixed) {
      bytes[offset++] = value
      bytes[offset++] = value >>> 8
    }
    else {
      const delta = value - previous
      let code = (delta << 1) ^ (delta >> 31)
      while (code >= 128) {
        bytes[offset++] = code | 128
        code >>>= 7
      }
      bytes[offset++] = code
      previous = value
    }
  }
  return offset
}

export function readIndices(bytes: Uint8Array, offset: number, end: number, indices: StudioMesh['indices'], vertices: number, fixed: boolean) {
  let value = 0
  for (let i = 0; i < indices.length; i++) {
    if (fixed) {
      value = bytes[offset++] | (bytes[offset++] << 8)
    }
    else {
      let code = 0
      for (let shift = 0; ; shift += 7) {
        if (shift > 14 || offset === end) {
          throw new RangeError('Invalid mesh index encoding')
        }
        const digit = bytes[offset++]
        code |= (digit & 127) << shift
        if (digit < 128) {
          if (shift && !digit) {
            throw new RangeError('Non-canonical mesh index')
          }
          break
        }
      }
      value += (code >>> 1) ^ -(code & 1)
    }
    if (value < 0 || value >= vertices) {
      throw new RangeError('Mesh index out of range')
    }
    indices[i] = value
  }
  if (offset !== end) {
    throw new RangeError('Trailing mesh index data')
  }
}
