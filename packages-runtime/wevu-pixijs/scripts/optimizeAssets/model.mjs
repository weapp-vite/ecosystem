import { Buffer } from 'node:buffer'
import { packStudioAsset, readStudioGltfMesh } from '@wevu/pixijs/studio'
import { withSparseGltf } from '@wevu/pixijs/studio/character'
import { check, extension, maxBytes, save } from './files.mjs'
import { align, readModel, serializeModel } from './gltf.mjs'

const compression = 'EXT_meshopt_compression'

function meshReader(doc, buffers) {
  // 用运行时自身的 accessor 规则检查图元。共享外部缓冲，避免为每个图元反复解码 data URI。
  const source = withSparseGltf({
    ...doc,
    extensionsRequired: doc.extensionsRequired?.filter(name => name !== 'KHR_texture_basisu'),
    buffers: buffers.map((bytes, i) => ({ byteLength: bytes.length, uri: String(i) })),
  })
  const resolved = []
  function resolveBuffer(uri) {
    const bytes = buffers[uri]
    resolved[uri] ??= bytes.length === bytes.buffer.byteLength ? bytes.buffer : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)
    return resolved[uri]
  }
  return (mesh, primitive) => readStudioGltfMesh(source, { mesh, primitive, resolveBuffer })
}

const components = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 }
const sizes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }

function viewLayouts(doc, read) {
  const layouts = new Map()
  function addView({ bufferView, byteOffset = 0 }, width, count, index) {
    const view = doc.bufferViews[bufferView]
    check(Number.isSafeInteger(bufferView) && view && Number.isSafeInteger(width) && width > 0, 'Invalid glTF accessor layout')
    // 先检查原始范围，不能让编码时的补齐字节掩盖被截断的关键帧或替换值。
    const sourceStride = view.byteStride ?? width
    check(Number.isSafeInteger(sourceStride) && sourceStride >= width && sourceStride <= 252
      && (view.byteStride === undefined || sourceStride % 4 === 0), 'Invalid glTF byteStride')
    check(Number.isSafeInteger(byteOffset) && byteOffset >= 0 && Number.isSafeInteger(count) && count > 0
      && byteOffset + (count - 1) * sourceStride + width <= view.byteLength, `Invalid glTF accessor range: ${bufferView}`)
    // 仅完整的 16/32 位索引序列使用 INDICES。其他情况按原始字节编码，不改变顺序或 accessor 偏移。
    const sequence = index && (width === 2 || width === 4) && view.byteStride === undefined && count * width === view.byteLength
    const mode = sequence ? 'INDICES' : 'ATTRIBUTES'
    const stride = sequence ? width : align(sourceStride)
    const previous = layouts.get(bufferView)
    if (!previous) {
      layouts.set(bufferView, { mode, stride })
    }
    else if (previous.mode !== mode || previous.stride !== stride) {
      // 同一视图可分段容纳不同宽度的时间、关键帧或稀疏数据。
      layouts.set(bufferView, { mode: 'ATTRIBUTES', stride: 4 })
    }
  }

  function addAccessor(id, index = false) {
    const accessor = doc.accessors[id]
    check(Number.isSafeInteger(id) && accessor, `Invalid glTF accessor: ${id}`)
    const { componentType, type, count, sparse } = accessor
    const width = sizes[componentType] * components[type]
    if (accessor.bufferView !== undefined) {
      addView(accessor, width, count, index)
    }
    if (sparse) {
      addView(sparse.indices, sizes[sparse.indices.componentType], sparse.count, true)
      addView(sparse.values, width, sparse.count, index)
    }
  }

  function addAttributes(attributes) {
    for (const id of Object.values(attributes)) {
      addAccessor(id)
    }
  }

  for (const [mesh, entry] of doc.meshes.entries()) {
    check(Array.isArray(entry.primitives) && entry.primitives.length, `Missing primitives: ${mesh}`)
    for (const [primitive, part] of entry.primitives.entries()) {
      check(!part.extensions?.KHR_draco_mesh_compression, 'Expected uncompressed mesh input')
      read(mesh, primitive)
      addAttributes(part.attributes)
      for (const target of part.targets ?? []) {
        addAttributes(target)
      }
      if (part.indices !== undefined) {
        addAccessor(part.indices, true)
      }
    }
  }
  for (const skin of doc.skins ?? []) {
    if (skin.inverseBindMatrices !== undefined) {
      addAccessor(skin.inverseBindMatrices)
    }
  }
  for (const animation of doc.animations ?? []) {
    for (const sampler of animation.samplers) {
      addAccessor(sampler.input)
      addAccessor(sampler.output)
    }
  }
  return layouts
}

function encodeViews(doc, buffers, layouts, encoder) {
  let size = 0
  let decoded = 0
  const chunks = []
  const pad = Buffer.alloc(3)
  for (const [i, view] of doc.bufferViews.entries()) {
    const { buffer, byteOffset = 0, byteLength } = view
    check(Number.isSafeInteger(buffer) && buffers[buffer] && Number.isSafeInteger(byteOffset) && byteOffset >= 0
      && Number.isSafeInteger(byteLength) && byteLength > 0 && byteLength <= buffers[buffer].length - byteOffset, `Invalid glTF bufferView: ${i}`)
    let data = buffers[buffer].subarray(byteOffset, byteOffset + byteLength)
    const layout = layouts.get(i)
    if (layout) {
      const { mode, stride } = layout
      // 交错属性最后一项可能没有尾部对齐字节。补齐虚拟缓冲，不更改 accessor 范围。
      const count = Math.ceil(byteLength / stride)
      const length = count * stride
      check(decoded + length <= 64 * 1024 * 1024, 'Decoded meshopt data exceeds 64 MiB')
      if (length !== byteLength) {
        const padded = Buffer.alloc(length)
        data.copy(padded)
        data = padded
      }
      data = encoder.encodeGltfBuffer(data, count, stride, mode)
      check(data.length <= 64 * 1024 * 1024, 'Encoded meshopt view exceeds 64 MiB')
      const ext = { buffer: 0, byteOffset: size, byteLength: data.length, byteStride: stride, count, mode }
      view.extensions = { ...view.extensions, [compression]: ext }
      view.buffer = 1
      view.byteOffset = decoded
      view.byteLength = length
      decoded += align(length)
    }
    else {
      view.buffer = 0
      view.byteOffset = size
    }
    chunks.push(data)
    size += data.length
    if (size % 4) {
      chunks.push(pad.subarray(0, align(size) - size))
      size = align(size)
    }
    check(size <= maxBytes, 'glTF bufferViews exceed 128 MiB')
  }
  doc.buffers = [{ byteLength: size }, { byteLength: decoded, extensions: { [compression]: { fallback: true } } }]
  doc.extensionsUsed = [...new Set([...(doc.extensionsUsed ?? []), compression])]
  doc.extensionsRequired = [...new Set([...(doc.extensionsRequired ?? []), compression])]
  return Buffer.concat(chunks, size)
}

/** .gltf/.glb 压缩全部三角图元并保留场景，.wva 只打包指定的局部图元。 */
export async function optimizeModel(input, output, { mesh, primitive } = {}) {
  const ext = extension(output, '.glb', '.gltf', '.wva')
  const single = ext === '.wva'
  check(single || (mesh === undefined && primitive === undefined), 'mesh and primitive require .wva output')
  const { doc, buffers } = readModel(input, ext)
  const read = meshReader(doc, buffers)
  let data
  if (single) {
    check([mesh, primitive].every(n => n === undefined || (Number.isSafeInteger(n) && n >= 0)), 'Invalid mesh or primitive index')
    data = packStudioAsset({ mesh: read(mesh ?? 0, primitive ?? 0) })
  }
  else {
    const layouts = viewLayouts(doc, read)
    const { MeshoptEncoder } = await import('meshoptimizer/encoder')
    await MeshoptEncoder.ready
    data = serializeModel(doc, encodeViews(doc, buffers, layouts, MeshoptEncoder), ext === '.glb')
  }
  return { output, bytes: save([[output, data]]) }
}
