import type { ResourceView } from './manager'
import type { ResourceManifest, ResourceSource } from './manifest'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createResourceManager } from './manager'
import { readResourceManifest } from './manifest'

function fixture() {
  const memory = new Map<string, unknown>()
  const storage = {
    get: (key: string) => memory.get(key),
    set: (key: string, data: unknown) => {
      memory.set(key, data)
    },
    remove: (key: string) => {
      memory.delete(key)
    },
  }
  const options = { namespace: 'spec', storage, maxBytes: 48, decode: (view: ResourceView) => view.json('map') as { x: number } }
  return { options, memory, cache: createResourceManager(options) }
}
function source(version: number, level = version, extra = new Uint8Array([0, 1, 128, 255])) {
  const data = new Map([
    ['map', new TextEncoder().encode(JSON.stringify({ x: level }))],
    ['art', extra],
    ['same', extra],
  ])
  const hits: string[] = []
  const manifest: ResourceManifest = {
    format: 'wevu-pack-v1',
    version,
    entries: Array.from(data, ([id, bytes]) => ({
      id,
      kind: id === 'map' ? 'json' : 'image',
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
    })),
  }
  const provider: ResourceSource = {
    manifest: async () => manifest,
    async load(e) {
      hits.push(e.id)
      return data.get(e.id)!
    },
  }
  return { provider, hits, manifest, data }
}

describe('versioned resource bundles', () => {
  it('preloads only selected content, deduplicates aliases and activates without fetching warm bytes again', async () => {
    const { cache, options } = fixture()
    const a = source(1)
    const b = source(2)
    expect(await cache.update(a.provider)).toMatchObject({ downloaded: 2, bytes: 11 })
    expect(a.hits).toHaveLength(2)
    const marks: number[] = []
    await cache.preload(b.provider, ['map'], { onProgress: n => marks.push(n) })
    expect(marks).toEqual([1])
    expect(b.hits).toEqual(['map'])
    expect(cache.current).toEqual({ x: 1 })
    expect(await cache.update(b.provider, { expected: b.manifest })).toMatchObject({ downloaded: 0, reused: 2, bytes: 0 })
    expect(b.hits).toEqual(['map'])
    expect(cache.current).toEqual({ x: 2 })
    const next = createResourceManager(options)
    expect(next.restore()).toBe(true)
    expect(next.current).toEqual({ x: 2 })
    expect(next.rollback()).toBe(true)
    expect(next.current).toEqual({ x: 1 })
    expect(next.trim()).toBe(0)
    expect(next.trim({ releasePrevious: true })).toBe(7)
    expect(next.rollback()).toBe(false)
    expect((await next.update(b.provider)).downloaded).toBe(1)
  })
  it('rejects a changed preview, reissued or downgraded versions, malformed entries and missing selections without network I/O', async () => {
    const { cache } = fixture()
    await cache.update(source(2).provider)
    const b = source(2, 3)
    await expect(cache.update(b.provider)).rejects.toThrow('version conflict')
    await expect(cache.update(source(1).provider)).rejects.toThrow('downgrade')
    const c = source(3)
    await expect(cache.update(c.provider, { expected: source(4).manifest })).rejects.toThrow('manifest changed')
    await expect(cache.preload(c.provider, ['missing'])).rejects.toThrow('selection')
    expect(c.hits).toEqual([])
    expect(b.hits).toEqual([])
    for (const patch of [{ id: '../x' }, { kind: 'script' }, { sha256: 'x' }, { bytes: -1 }, { bytes: 16777217 }]) {
      expect(() => readResourceManifest({ ...b.manifest, entries: [{ ...b.manifest.entries[0], ...patch }] })).toThrow()
    }
    expect(() => readResourceManifest({ ...b.manifest, entries: [...b.manifest.entries, b.manifest.entries[0]] })).toThrow()
  })
  it('recovers from corruption and rejects partial downloads, decode failure and mixed revisions', async () => {
    const { cache, memory, options } = fixture()
    const b = source(2)
    await cache.update(source(1).provider)
    await expect(cache.update({ ...b.provider, load: async () => new Uint8Array(7) })).rejects.toThrow('integrity')
    await expect(
      cache.update({
        ...b.provider,
        load: async () => {
          throw new Error('disconnect')
        },
      }),
    ).rejects.toThrow('disconnect')
    const invalid = createResourceManager({
      ...options,
      decode: (view) => {
        if (view.manifest.version > 1) {
          throw new Error('wrong map')
        }
        return view.json('map')
      },
    })
    await expect(invalid.update(b.provider)).rejects.toThrow('wrong map')
    expect(cache.current).toEqual({ x: 1 })
    await cache.update(b.provider)
    const hash = b.manifest.entries.find(e => e.id === 'map')!.sha256
    const key = [...memory.keys()].find(k => k.includes(hash))!
    memory.set(key, 'b:invalid')
    const restored = createResourceManager(options)
    restored.restore()
    expect(restored.current).toEqual({ x: 1 })
    expect(restored.previous).toBeNull()
    await expect(cache.update(source(3).provider)).rejects.toThrow('reopen')
  })
  it('bounds the union of rollback, current and staged files and reclaims only cold content', async () => {
    const { options } = fixture()
    const cache = createResourceManager({ ...options, maxBytes: 25 })
    await cache.update(source(1).provider)
    await cache.update(source(2).provider)
    await cache.preload(source(3).provider)
    const fourth = source(4)
    await cache.preload(fourth.provider)
    expect(cache.cacheBytes).toBe(25)
    expect(cache.trim()).toBe(7)
    expect(cache.cacheBytes).toBe(18)
    const large = source(5, 5, new Uint8Array(20))
    await expect(cache.update(large.provider)).rejects.toThrow('budget')
    expect(large.hits).toEqual([])
    expect(cache.rollback()).toBe(true)
    expect(cache.current).toEqual({ x: 1 })
  })
  it('keeps the published game and persisted version when a chunk write fails', async () => {
    const { cache, options, memory } = fixture()
    await cache.update(source(1).provider)
    const full = createResourceManager({
      ...options,
      storage: {
        ...options.storage,
        set(key, v) {
          if (key.endsWith('.0')) {
            throw new Error('quota')
          }
          memory.set(key, v)
        },
      },
    })
    full.restore()
    await expect(full.update(source(2).provider)).rejects.toThrow('quota')
    expect(full.current).toEqual({ x: 1 })
    const again = createResourceManager(options)
    again.restore()
    expect(again.current).toEqual({ x: 1 })
    expect((await again.update(source(2).provider)).downloaded).toBe(1)
  })
  it('round-trips multi-chunk binary data and rejects a late write after release', async () => {
    const { options } = fixture()
    const blob = Uint8Array.from({ length: 131075 }, (_, i) => i % 256)
    const cfg = { ...options, maxBytes: 200000, decode: (view: ResourceView) => view.bytes('art') }
    const api = createResourceManager(cfg)
    await api.update(source(1, 1, blob).provider)
    api.current![0] = 1
    const next = createResourceManager(cfg)
    next.restore()
    expect(next.current?.length).toBe(blob.length)
    expect(Buffer.from(next.current!).equals(Buffer.from(blob))).toBe(true)
    const pending = next.update(source(2, 2, blob).provider)
    const repeated = next.update(source(3).provider)
    next.dispose()
    await expect(pending).rejects.toThrow('disposed')
    await expect(repeated).rejects.toThrow('in progress')
    const reopened = createResourceManager(cfg)
    reopened.restore()
    expect(reopened.active?.version).toBe(1)
  })
})
