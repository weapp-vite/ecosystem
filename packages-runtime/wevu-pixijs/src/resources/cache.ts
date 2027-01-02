import type { MiniGameStorage } from '../gameSave'
import type { ResourceEntry, ResourceManifest } from './manifest'
import { hashBytes, readResourceManifest } from './manifest'

// 资源按原始字节计费。分片避免微信的单键大小限制，实际存储配额还须计入宿主编码。
const chunkSize = 65536
const maxItems = 2048
interface Index {
  generation: number
  active: ResourceManifest | null
  previous: ResourceManifest | null
  files: Map<string, number>
}
function checksum(text: string) {
  // 只有规范化后的 ASCII 标识、类型、摘要与整数进入索引。
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) {
    bytes[i] = text.charCodeAt(i)
  }
  return hashBytes(bytes)
}
function parse(text: unknown): Index | undefined {
  if (typeof text !== 'string' || text.length > 900000 || text[64] !== ':' || checksum(text.slice(65)) !== text.slice(0, 64)) {
    return
  }
  const { generation, active, previous, files, format } = JSON.parse(text.slice(65))
  if (format !== 1 || !Number.isSafeInteger(generation) || generation < 1 || !Array.isArray(files) || files.length > maxItems) {
    throw new Error('Invalid resource index')
  }
  const inventory = new Map<string, number>()
  for (const [hash, size] of files) {
    if (
      typeof hash !== 'string'
      || !/^[a-f\d]{64}$/.test(hash)
      || !Number.isInteger(size)
      || size < 1
      || size > 16777216
      || inventory.has(hash)
    ) {
      throw new Error('Invalid cached resource')
    }
    inventory.set(hash, size)
  }
  return {
    generation,
    active: active && readResourceManifest(active),
    previous: previous && readResourceManifest(previous),
    files: inventory,
  }
}
function total(files: Map<string, number>) {
  let bytes = 0
  for (const size of files.values()) {
    bytes += size
  }
  return bytes
}
function protect(manifest: ResourceManifest | null, keys: Set<string>) {
  for (const entry of manifest?.entries ?? []) {
    keys.add(entry.sha256)
  }
}
function encode(bytes: Uint8Array) {
  let text = 'b:'
  for (let i = 0; i < bytes.length; i += 4096) {
    text += String.fromCharCode(...bytes.subarray(i, i + 4096))
  }
  return text
}
export function createResourceCache(storage: MiniGameStorage, namespace: string, limit: number) {
  if (!/^[\w.-]{1,64}$/.test(namespace) || !Number.isSafeInteger(limit) || limit <= 0) {
    throw new RangeError('Invalid resource cache options')
  }
  const prefix = `wevu.resources.${namespace}.`
  const keys = [`${prefix}index0`, `${prefix}index1`]
  const head = keys.map(k => storage.get(k))
  const a = parse(head[0])
  const b = parse(head[1])
  if (!a && !b && head.some(v => v !== undefined && v !== null && v !== '')) {
    throw new Error('Damaged resource index')
  }
  let index: Index
    = a && (!b || a.generation > b.generation) ? a : (b ?? { generation: 0, active: null, previous: null, files: new Map() })
  function guard() {
    if (keys.some((key, i) => storage.get(key) !== head[i])) {
      throw new Error('Resource store changed; reopen manager')
    }
  }
  function commit(active: ResourceManifest | null, previous: ResourceManifest | null, files = index.files) {
    guard()
    const generation = index.generation + 1
    const bank = generation % 2
    const body = JSON.stringify({ format: 1, generation, active, previous, files: Array.from(files) })
    const value = `${checksum(body)}:${body}`
    if (!Number.isSafeInteger(generation) || value.length > 900000) {
      throw new RangeError('Resource index too large')
    }
    storage.set(keys[bank]!, value)
    const persisted = storage.get(keys[bank]!)
    if (persisted !== value) {
      throw new Error('Resource index write failed')
    }
    head[bank] = value
    index = { generation, active, previous, files }
  }
  function read(entry: ResourceEntry) {
    const { sha256, bytes } = entry
    if (index.files.get(sha256) !== bytes) {
      return
    }
    const data = new Uint8Array(bytes)
    for (let i = 0; i < bytes; i += chunkSize) {
      const text = storage.get(`${prefix}${sha256}.${i}`)
      const count = Math.min(chunkSize, bytes - i)
      if (typeof text !== 'string' || !text.startsWith('b:') || text.length !== count + 2) {
        return
      }
      for (let j = 0; j < count; j++) {
        data[i + j] = text.charCodeAt(j + 2)
      }
    }
    return hashBytes(data) === sha256 ? data : undefined
  }
  function erase(hash: string, size: number) {
    for (let i = 0; i < size; i += chunkSize) {
      storage.remove(`${prefix}${hash}.${i}`)
    }
  }
  function plan(entries: Map<string, ResourceEntry>) {
    const files = new Map(index.files)
    const pinned = new Set(entries.keys())
    protect(index.active, pinned)
    protect(index.previous, pinned)
    for (const [hash, file] of entries) {
      files.delete(hash)
      files.set(hash, file.bytes)
    }
    let bytes = total(files)
    for (const [hash, size] of files) {
      if (bytes <= limit && files.size <= maxItems) {
        break
      }
      if (!pinned.has(hash)) {
        files.delete(hash)
        bytes -= size
      }
    }
    if (bytes > limit || files.size > maxItems) {
      throw new RangeError('Resource budget exceeded')
    }
    return files
  }
  function install(files: Map<string, number>, pending: Map<string, Uint8Array>) {
    guard()
    // 删除的只能是未引用缓存。先登记暂存区，进程中断时仍可定位和回收不完整的分片。
    for (const [key, size] of index.files) {
      if (!files.has(key)) {
        erase(key, size)
      }
    }
    const order = index.files.keys()
    if (pending.size || files.size !== index.files.size || Array.from(files.keys()).some(k => k !== order.next().value)) {
      commit(index.active, index.previous, files)
    }
    for (const [hash, bytes] of pending) {
      for (let i = 0; i < bytes.length; i += chunkSize) {
        const key = `${prefix}${hash}.${i}`
        const text = encode(bytes.subarray(i, i + chunkSize))
        storage.set(key, text)
        if (storage.get(key) !== text) {
          throw new Error('Resource write failed')
        }
      }
    }
  }
  function trim(releasePrevious: boolean) {
    guard()
    const keep = new Set<string>()
    protect(index.active, keep)
    if (!releasePrevious) {
      protect(index.previous, keep)
    }
    const files = new Map(index.files)
    let freed = 0
    if (releasePrevious && index.previous) {
      commit(index.active, null)
    }
    for (const [hash, size] of files) {
      if (keep.has(hash)) {
        continue
      }
      erase(hash, size)
      files.delete(hash)
      freed += size
    }
    if (freed) {
      commit(index.active, index.previous, files)
    }
    return freed
  }
  return {
    get active() {
      return index.active
    },
    get previous() {
      return index.previous
    },
    get bytes() {
      return total(index.files)
    },
    guard,
    read,
    plan,
    install,
    commit,
    trim,
  }
}
