import pngjs from 'pngjs'
import { check, extension, readBytes } from './files.mjs'

/** pngjs 对非交错图按扫描线大小限制解压量。先验证尺寸，避免伪造 IHDR 扩大分配。 */
export function readPng(path) {
  extension(path, '.png')
  const bytes = readBytes(path)
  check(bytes.length >= 45 && bytes.readUInt32BE(8) === 13 && bytes.toString('ascii', 12, 16) === 'IHDR', `Invalid PNG: ${path}`)
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  check(width > 0 && height > 0 && width <= 4096 && height <= 4096 && bytes[28] === 0, `Expected a non-interlaced PNG up to 4096 × 4096: ${path}`)
  for (let offset = 33; ;) {
    check(offset + 12 <= bytes.length, `Truncated PNG: ${path}`)
    const type = bytes.toString('ascii', offset + 4, offset + 8)
    check(type !== 'IHDR', `Duplicate PNG header: ${path}`)
    if (type === 'IEND') {
      check(offset + 12 === bytes.length && !bytes.readUInt32BE(offset), `Invalid PNG end: ${path}`)
      break
    }
    offset += 12 + bytes.readUInt32BE(offset)
  }
  return { width, height, rgba: pngjs.PNG.sync.read(bytes).data }
}
