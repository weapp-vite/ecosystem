import type { MiniGameStorage } from '../gameSave'
import type { ResourceEntry, ResourceManifest, ResourceSource } from './manifest'
import { createResourceCache } from './cache'
import { hashBytes, readResourceManifest, resourceText } from './manifest'

export interface ResourceView {
  readonly manifest: ResourceManifest
  /** 获取独立的字节视图，允许解码器转移或修改。 */
  bytes: (id: string) => Uint8Array
  json: (id: string) => unknown
}
export interface ResourceOptions<T> {
  namespace: string
  storage: MiniGameStorage
  /** 原始资源字节的上限，包括暂存和回滚所需的独有文件。 */
  maxBytes: number
  /** 在替换当前内容前校验、解码整个场景。不得在这里修改运行中的场景。 */
  decode: (view: ResourceView) => T
}
export interface ResourceReport {
  readonly version: number
  readonly downloaded: number
  readonly reused: number
  readonly bytes: number
}
export interface ResourceLoadOptions {
  readonly onProgress?: (loaded: number, total: number) => void
  /** 指定已预览的清单，防止服务器在用户确认前更换版本。 */
  readonly expected?: ResourceManifest
}
function equal(a: ResourceManifest, b: ResourceManifest) {
  return a.version === b.version && JSON.stringify(a) === JSON.stringify(b)
}
function viewOf(manifest: ResourceManifest, data: Map<string, Uint8Array>): ResourceView {
  const byId = new Map(manifest.entries.map(entry => [entry.id, entry]))
  function get(id: string, json = false) {
    const entry = byId.get(id)
    if (!entry || (json && entry.kind !== 'json')) {
      throw new Error(`Invalid resource reference: ${id}`)
    }
    const payload = data.get(entry.sha256)
    if (!payload) {
      throw new Error(`Missing resource: ${id}`)
    }
    return payload
  }
  return { manifest, bytes: id => new Uint8Array(get(id)), json: id => JSON.parse(resourceText(get(id, true))) }
}
/** 资源包只负责数据。校验、预载及解码全部成功且索引落盘后，才发布新版本。 */
export function createResourceManager<T>({ namespace, storage, maxBytes, decode }: ResourceOptions<T>) {
  const cache = createResourceCache(storage, namespace, maxBytes)
  let current: T | undefined
  let busy = false
  let disposed = false
  function check() {
    if (disposed) {
      throw new Error('Resource manager disposed')
    }
    if (busy) {
      throw new Error('Resource operation in progress')
    }
    cache.guard()
  }
  function publish(manifest: ResourceManifest, data: Map<string, Uint8Array>) {
    const result = decode(viewOf(manifest, data))
    if (result === undefined || typeof (result as { then?: unknown })?.then === 'function') {
      throw new TypeError('Expected synchronous resource decoder')
    }
    return result
  }
  function cached(manifest: ResourceManifest) {
    const data = new Map<string, Uint8Array>()
    for (const entry of manifest.entries) {
      if (data.has(entry.sha256)) {
        continue
      }
      const payload = cache.read(entry)
      if (!payload) {
        throw new Error(`Damaged resource: ${entry.id}`)
      }
      data.set(entry.sha256, payload)
    }
    return publish(manifest, data)
  }
  function offline(rollback: boolean) {
    check()
    busy = true
    try {
      const chosen = rollback ? cache.previous : cache.active
      if (!chosen) {
        return false
      }
      let result: T
      try {
        result = cached(chosen)
      }
      catch (error) {
        if (rollback || !cache.previous) {
          throw error
        }
        const fallback = cache.previous
        result = cached(fallback)
        cache.commit(fallback, null)
        current = result
        return true
      }
      if (rollback) {
        cache.commit(chosen, cache.active)
      }
      current = result
      return true
    }
    finally {
      busy = false
    }
  }
  async function load(
    source: ResourceSource,
    activate: boolean,
    ids: readonly string[] | undefined,
    options?: ResourceLoadOptions,
  ): Promise<ResourceReport> {
    check()
    busy = true
    try {
      const expected = options?.expected && readResourceManifest(options.expected)
      const selected = ids && new Set(ids)
      const manifest = readResourceManifest(await source.manifest())
      if (disposed) {
        throw new Error('Resource manager disposed')
      }
      if (expected && !equal(expected, manifest)) {
        throw new Error('Resource manifest changed')
      }
      if (cache.active && manifest.version < cache.active.version) {
        throw new Error('Resource downgrade requires explicit rollback')
      }
      for (const previous of [cache.active, cache.previous]) {
        if (previous && manifest.version === previous.version && !equal(previous, manifest)) {
          throw new Error('Resource version conflict')
        }
      }
      const unique = new Map<string, ResourceEntry>()
      for (const entry of manifest.entries) {
        if (selected && !selected.delete(entry.id)) {
          continue
        }
        if (!unique.has(entry.sha256)) {
          unique.set(entry.sha256, entry)
        }
      }
      if (!unique.size || selected?.size) {
        throw new RangeError('Invalid resource selection')
      }
      const plan = cache.plan(unique)
      const data = new Map<string, Uint8Array>()
      const pending = new Map<string, Uint8Array>()
      const queue = unique.values()
      let bytes = 0
      let failed = false
      async function worker() {
        for (const entry of queue) {
          if (failed || disposed) {
            return
          }
          let payload = cache.read(entry)
          if (!payload) {
            const raw = await source.load(entry)
            if (failed || disposed) {
              return
            }
            if (!(raw instanceof Uint8Array) || raw.byteLength !== entry.bytes || hashBytes(raw) !== entry.sha256) {
              throw new Error(`Resource integrity mismatch: ${entry.id}`)
            }
            payload = new Uint8Array(raw)
            pending.set(entry.sha256, payload)
            bytes += payload.length
          }
          data.set(entry.sha256, payload)
          options?.onProgress?.(data.size, unique.size)
        }
      }
      try {
        await Promise.all(Array.from({ length: Math.min(3, unique.size) }, worker))
      }
      catch (error) {
        failed = true
        throw error
      }
      if (disposed) {
        throw new Error('Resource manager disposed')
      }
      const result = activate ? publish(manifest, data) : undefined
      if (disposed) {
        throw new Error('Resource manager disposed')
      }
      cache.install(plan, pending)
      if (activate) {
        if (cache.active?.version !== manifest.version) {
          cache.commit(manifest, cache.active)
        }
        current = result
      }
      return { version: manifest.version, downloaded: pending.size, reused: unique.size - pending.size, bytes }
    }
    finally {
      busy = false
    }
  }
  return {
    get current() {
      return current
    },
    get active() {
      return cache.active
    },
    get previous() {
      return cache.previous
    },
    get cacheBytes() {
      return cache.bytes
    },
    restore: () => offline(false),
    rollback: () => offline(true),
    preload: (source: ResourceSource, ids?: readonly string[], options?: ResourceLoadOptions) => load(source, false, ids, options),
    update: (source: ResourceSource, options?: ResourceLoadOptions) => load(source, true, undefined, options),
    trim(options?: { releasePrevious?: boolean }) {
      check()
      return cache.trim(options?.releasePrevious === true)
    },
    dispose() {
      disposed = true
      current = undefined
    },
  }
}
