import type { ResourceSource, ResourceView } from '@wevu/pixijs/resources'
import type { MiniGameStorage } from '@wevu/pixijs/save'
import { createResourceManager, readResourceManifest } from '@wevu/pixijs/resources'

export interface Port {
  name: string
  colors: string[]
  night: boolean
  course: number[]
  ship: Uint8Array
}

/** 只接受关卡配置和调色板索引，不接收脚本、表达式或 URL。 */
function decodePort(view: ResourceView): Port {
  const sky = view.json('sky') as { name: string, colors: string[], night: boolean }
  const course = view.json('course')
  const ship = view.bytes('ship')
  if (
    view.manifest.entries.length !== 3
    || !view.manifest.entries.some(e => e.id === 'ship' && e.kind === 'binary')
    || typeof sky?.name !== 'string'
    || !sky.name.trim()
    || sky.name.length > 8
    || typeof sky.night !== 'boolean'
    || !Array.isArray(sky.colors)
    || sky.colors.length !== 12
    || sky.colors.some(c => typeof c !== 'string' || !/^#[a-f0-9]{6}$/i.test(c))
    || !Array.isArray(course)
    || course.length !== 5
    || course.some(n => !Number.isInteger(n) || n < 0 || n > 2)
    || ship.length !== 486
    || ship.some(n => n > 5)
  ) {
    throw new TypeError('Invalid harbor artwork')
  }
  return { name: sky.name, night: sky.night, colors: sky.colors, course, ship }
}
interface Library {
  packs: unknown[]
  blobs: Record<string, string | number[]>
}
export function portSource(library: Library, index: number): ResourceSource {
  const manifest = readResourceManifest(library.packs[index])
  return {
    manifest: async () => manifest,
    async load(entry) {
      const body = library.blobs[entry.sha256]
      if (!body) {
        throw new Error('Missing bundled resource')
      }
      if (typeof body !== 'string') {
        return new Uint8Array(body)
      }
      return Uint8Array.from(body.split(''), s => s.charCodeAt(0))
    },
  }
}
export function createBeacon(storage: MiniGameStorage, library: Library) {
  const limit = 1024 * 1024
  const packs = createResourceManager({ namespace: 'mail-harbor', storage, maxBytes: limit, decode: decodePort })
  let prepared: ResourceSource | undefined
  let next = 0
  let score = 0
  let delivered = 0
  function active() {
    const port = packs.current
    if (!port) {
      throw new Error('Harbor not ready')
    }
    return port
  }
  function clear() {
    prepared = undefined
    next = 0
  }
  return {
    get port() {
      return active()
    },
    get state() {
      return {
        name: active().name,
        version: packs.active!.version,
        previous: packs.previous?.version ?? 0,
        next,
        cache: packs.cacheBytes,
        score,
        delivered,
        target: active().course[delivered] ?? -1,
      }
    },
    async start() {
      if (packs.restore()) {
        return '已从本机恢复航线。'
      }
      await packs.update(portSource(library, 0))
      return '已加载随包资源。'
    },
    deliver(lane: number) {
      if (delivered === 5) {
        return '本轮已送达，重新出航可再玩一轮。'
      }
      if (lane !== active().course[delivered]) {
        return '请选发光的信标。'
      }
      delivered++
      score += 10
      return delivered === 5 ? '五封信全部送达。' : '投递成功，积分 +10。'
    },
    reset() {
      delivered = 0
      score = 0
    },
    async preload(remote?: ResourceSource) {
      const source = remote ?? portSource(library, packs.active!.version)
      const manifest = readResourceManifest(await source.manifest())
      if (manifest.version <= packs.active!.version) {
        throw new Error('Not a newer harbor')
      }
      const pinned = { manifest: async () => manifest, load: source.load.bind(source) }
      const report = await packs.preload(pinned)
      prepared = pinned
      next = manifest.version
      return report
    },
    async apply() {
      if (!prepared) {
        throw new Error('No prepared harbor')
      }
      const report = await packs.update(prepared)
      clear()
      return report
    },
    async checkFailure() {
      const source = portSource(library, 0)
      const manifest = readResourceManifest(await source.manifest())
      const broken = {
        ...manifest,
        version: Math.max(packs.active!.version, packs.previous?.version ?? 0) + 1,
        entries: manifest.entries.map(e => (e.id === 'course' ? { ...e, sha256: '0'.repeat(64) } : e)),
      }
      await packs.update({
        manifest: async () => broken,
        load: e => source.load(manifest.entries.find(original => original.id === e.id)!),
      })
    },
    rollback() {
      if (!packs.rollback()) {
        throw new Error('No backup harbor')
      }
      clear()
    },
    clean(releasePrevious = false) {
      const freed = packs.trim({ releasePrevious })
      clear()
      return freed
    },
    dispose: packs.dispose,
  }
}
