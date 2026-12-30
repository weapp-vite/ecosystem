import { Buffer } from 'node:buffer'
import { realpathSync } from 'node:fs'
import { dirname, extname } from 'node:path'
import { check, extension, localFile, maxBytes, readBytes } from './files.mjs'

const magic = 0x46546C67
const jsonChunk = 0x4E4F534A
const binChunk = 0x004E4942
const utf8 = new TextDecoder('utf-8', { fatal: true })
const mime = new Map([['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.webp', 'image/webp'], ['.ktx2', 'image/ktx2']])

export function align(size) {
  return Math.ceil(size / 4) * 4
}

function parseGlb(bytes) {
  check(bytes.length >= 20 && bytes.readUInt32LE(0) === magic && bytes.readUInt32LE(4) === 2 && bytes.readUInt32LE(8) === bytes.length, 'Invalid GLB header')
  const offset = 20 + bytes.readUInt32LE(12)
  check(bytes.readUInt32LE(16) === jsonChunk && offset % 4 === 0 && offset <= bytes.length, 'Invalid GLB JSON chunk')
  const doc = JSON.parse(utf8.decode(bytes.subarray(20, offset)))
  if (offset === bytes.length) {
    return { doc }
  }
  check(offset + 8 <= bytes.length && bytes.readUInt32LE(offset + 4) === binChunk && bytes.length % 4 === 0
    && offset + 8 + bytes.readUInt32LE(offset) === bytes.length, 'Expected a single aligned GLB BIN chunk')
  return { doc, bin: bytes.subarray(offset + 8) }
}

function dataUri(uri, prefix) {
  const payload = uri.slice(prefix.length)
  check(payload.length > 0 && payload.length % 4 === 0 && /^[A-Z0-9+/]+={0,2}$/i.test(payload), 'Invalid base64 data URI')
  return Buffer.from(payload, 'base64')
}

/** 统一解析外部、内联和 GLB 资源，调用方不必为输出文件复制原目录。 */
export function readModel(input, target) {
  const glb = extension(input, '.gltf', '.glb') === '.glb'
  const source = readBytes(input)
  const { doc, bin } = glb ? parseGlb(source) : { doc: JSON.parse(utf8.decode(source)) }
  check(doc?.asset?.version === '2.0' && Array.isArray(doc.buffers) && Array.isArray(doc.bufferViews)
    && Array.isArray(doc.accessors) && Array.isArray(doc.meshes) && doc.meshes.length, 'Expected a glTF 2.0 mesh')
  check(!bin || doc.buffers[0]?.uri === undefined, 'Unexpected GLB BIN chunk')
  // 压缩文件的回退缓冲可能没有 URI；在尝试解析外部资源前识别它。
  const compressed = doc.bufferViews.some(view => view.extensions?.EXT_meshopt_compression || view.extensions?.KHR_meshopt_compression)
  check(!compressed, 'Expected uncompressed mesh input')
  const root = dirname(realpathSync(input))
  let remaining = maxBytes
  function resource(uri, pattern) {
    check(typeof uri === 'string', 'Missing glTF resource URI')
    const prefix = uri.match(pattern)?.[0]
    const data = prefix ? dataUri(uri, prefix) : readBytes(localFile(root, uri), remaining)
    remaining -= data.length
    check(remaining >= 0, 'glTF resources exceed 128 MiB')
    return data
  }
  const buffers = doc.buffers.map(({ uri, byteLength }, index) => {
    check(Number.isSafeInteger(byteLength) && byteLength > 0 && byteLength <= remaining, `Invalid glTF buffer size: ${index}`)
    if (index === 0 && bin) {
      check(align(byteLength) === bin.length, 'Invalid GLB BIN length')
      remaining -= byteLength
      return bin.subarray(0, byteLength)
    }
    const bytes = resource(uri, /^data:application\/(?:octet-stream|gltf-buffer);base64,/)
    check(bytes.length === byteLength, `Invalid glTF buffer length: ${index}`)
    return bytes
  })
  if (target !== '.wva') {
    for (const image of doc.images ?? []) {
      if (image.uri === undefined) {
        check(Number.isSafeInteger(image.bufferView) && doc.bufferViews[image.bufferView], 'Invalid glTF image view')
        continue
      }
      const { uri } = image
      const prefix = /^data:(image\/(?:png|jpeg|webp|ktx2));base64,/
      const type = prefix.exec(uri)?.[1] ?? mime.get(extname(decodeURIComponent(uri)).toLowerCase())
      check(type && image.bufferView === undefined && (!image.mimeType || image.mimeType === type), 'Invalid glTF image type or URI')
      const data = resource(uri, prefix)
      if (target === '.glb') {
        // GLB 直接存放原始图片，不把 Base64 的空间开销带入二进制容器。
        image.mimeType = type
        image.bufferView = doc.bufferViews.length
        doc.bufferViews.push({ buffer: buffers.length, byteLength: data.length })
        buffers.push(data)
        delete image.uri
      }
      else if (!uri.startsWith('data:')) {
        image.uri = `data:${type};base64,${data.toString('base64')}`
      }
    }
  }
  return { doc, buffers }
}

export function serializeModel(doc, data, glb) {
  if (!glb) {
    doc.buffers[0].uri = `data:application/octet-stream;base64,${data.toString('base64')}`
    return Buffer.from(JSON.stringify(doc))
  }
  const json = Buffer.from(JSON.stringify(doc))
  const offset = 20 + align(json.length)
  const bytes = Buffer.alloc(offset + 8 + align(data.length))
  bytes.writeUInt32LE(magic, 0)
  bytes.writeUInt32LE(2, 4)
  bytes.writeUInt32LE(bytes.length, 8)
  bytes.writeUInt32LE(offset - 20, 12)
  bytes.writeUInt32LE(jsonChunk, 16)
  json.copy(bytes, 20)
  bytes.fill(0x20, 20 + json.length, offset)
  bytes.writeUInt32LE(bytes.length - offset - 8, offset)
  bytes.writeUInt32LE(binChunk, offset + 4)
  data.copy(bytes, offset + 8)
  return bytes
}
