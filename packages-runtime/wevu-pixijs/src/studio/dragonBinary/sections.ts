import type { Json } from '../illustration/json'
import { integer, num, object } from '../illustration/json'

export function check(ok: unknown, field: string): asserts ok {
  if (!ok) {
    throw new RangeError(`Invalid or unsupported DragonBones DBDT ${field}`)
  }
}

/** 数据段的偏移以元素为单位。显式读取小端序，允许宿主传入任意位置的子视图。 */
class Section {
  readonly length: number

  constructor(private view: DataView, private kind: 'int16' | 'uint16' | 'float32') {
    this.length = view.byteLength / (kind === 'float32' ? 4 : 2)
  }

  range(offset: number, count: number) {
    check(offset >= 0 && count >= 0 && offset + count <= this.length, 'array offset or length')
  }

  get(index: number) {
    if (this.kind === 'float32') {
      return num(this.view.getFloat32(index * 4, true))
    }
    return this.kind === 'uint16' ? this.view.getUint16(index * 2, true) : this.view.getInt16(index * 2, true)
  }

  // Int16 段中的地址实际占满 16 位，须先单独判断 -1 之类的哨兵值。
  address(index: number) {
    return this.view.getUint16(index * 2, true)
  }

  values(offset: number, count: number) {
    this.range(offset, count)
    const values: number[] = []
    for (let i = 0; i < count; i++) {
      values.push(this.get(offset + i))
    }
    return values
  }
}

function headerJson(bytes: Uint8Array) {
  // 小程序不一定提供 TextDecoder。仅转义非 ASCII 字节和百分号，保留 JSON 自身的转义。
  let end = bytes.length
  while (end && !bytes[end - 1]) {
    end--
  }
  let text = ''
  for (let i = 0; i < end; i++) {
    const b = bytes[i]!
    text += b >= 128 || b === 37 ? `%${b.toString(16)}` : String.fromCharCode(b)
  }
  return object(JSON.parse(decodeURIComponent(text)))
}

export interface Sections {
  header: Json
  ints: Section
  floats: Section
  frameInts: Section
  frameFloats: Section
  frames: Section
  timelines: Section
  colors: Section
}

export function sections(data: ArrayBuffer | ArrayBufferView): Sections {
  const view = ArrayBuffer.isView(data) ? new DataView(data.buffer, data.byteOffset, data.byteLength) : new DataView(data)
  check(view.byteLength >= 12 && view.getUint32(0) === 0x44424454, 'magic or header')
  const length = view.getUint32(8, true)
  const start = 12 + length
  check(length && start <= view.byteLength, 'header length')
  const header = headerJson(new Uint8Array(view.buffer, view.byteOffset + 12, length))
  check(typeof header.version === 'string' && /^5\.\d+(?:\.\d+)?$/.test(header.version), 'version')
  check(Array.isArray(header.offset) && (header.offset.length === 12 || header.offset.length === 14), 'section table')
  const offsets: unknown[] = header.offset
  let end = 0
  function section(i: number, kind: 'int16' | 'uint16' | 'float32' = 'int16') {
    const offset = integer(offsets[i])
    const size = integer(offsets[i + 1])
    const stride = kind === 'float32' ? 4 : 2
    check(offset % stride === 0 && size % stride === 0 && (!size || offset >= end) && start + offset + size <= view.byteLength, 'section offset or length')
    if (size) {
      end = offset + size
    }
    return new Section(new DataView(view.buffer, view.byteOffset + start + offset, size), kind)
  }
  const ints = section(0)
  const floats = section(2, 'float32')
  const frameInts = section(4)
  const frameFloats = section(6, 'float32')
  const frames = section(8)
  const timelines = section(10, 'uint16')
  const colors = offsets.length === 14 ? section(12) : undefined
  delete header.offset
  return { header, ints, floats, frameInts, frameFloats, frames, timelines, colors: colors?.length ? colors : ints }
}
