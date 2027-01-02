import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

export interface ResourceEntry {
  readonly id: string
  readonly kind: 'json' | 'image' | 'audio' | 'model' | 'binary'
  readonly bytes: number
  readonly sha256: string
}
export interface ResourceManifest {
  readonly format: 'wevu-pack-v1'
  readonly version: number
  readonly entries: readonly ResourceEntry[]
}
export interface ResourceSource {
  manifest: () => Promise<unknown>
  load: (entry: ResourceEntry) => Promise<Uint8Array>
}
const kinds = new Set(['json', 'image', 'audio', 'model', 'binary'])
export function hashBytes(bytes: Uint8Array) {
  return bytesToHex(sha256(bytes))
}
/** 校验清单，并复制为按资源标识排序的不可变快照。资源地址只能由可信来源按摘要构造。 */
export function readResourceManifest(raw: unknown): ResourceManifest {
  const m = raw as ResourceManifest
  if (
    m?.format !== 'wevu-pack-v1'
    || !Number.isSafeInteger(m.version)
    || m.version < 1
    || !Array.isArray(m.entries)
    || !m.entries.length
    || m.entries.length > 512
    || Object.keys(m).length !== 3
  ) {
    throw new TypeError('Invalid resource manifest')
  }
  const names = new Set<string>()
  const lengths = new Map<string, number>()
  const entries: ResourceEntry[] = []
  for (const file of m.entries) {
    if (
      typeof file?.id !== 'string'
      || !/^[a-z][a-z0-9_-]{0,47}$/.test(file.id)
      || names.has(file.id)
      || !kinds.has(file.kind)
      || !Number.isInteger(file.bytes)
      || file.bytes < 1
      || file.bytes > 16_777_216
      || typeof file.sha256 !== 'string'
      || !/^[a-f\d]{64}$/.test(file.sha256)
      || Object.keys(file).length !== 4
    ) {
      throw new TypeError('Invalid resource entry')
    }
    const previous = lengths.get(file.sha256)
    if (previous !== undefined && previous !== file.bytes) {
      throw new TypeError('Inconsistent resource size')
    }
    lengths.set(file.sha256, file.bytes)
    names.add(file.id)
    entries.push(Object.freeze({ id: file.id, kind: file.kind, bytes: file.bytes, sha256: file.sha256 }))
  }
  entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return Object.freeze({ format: 'wevu-pack-v1', version: m.version, entries: Object.freeze(entries) })
}

export function resourceText(bytes: Uint8Array) {
  // 部分微信和小游戏宿主没有 TextDecoder；把连续的 ASCII 直接拼入结果。

  let encoded = ''
  for (let i = 0; i < bytes.length;) {
    const start = i
    const end = Math.min(start + 4096, bytes.length)
    while (i < end && bytes[i]! < 128 && bytes[i] !== 37) {
      i++
    }
    if (i !== start) {
      encoded += String.fromCharCode(...bytes.subarray(start, i))
    }
    if (i < end) {
      encoded += `%${bytes[i++]!.toString(16)}`
    }
  }
  return decodeURIComponent(encoded).replace(/^\uFEFF/, '')
}
