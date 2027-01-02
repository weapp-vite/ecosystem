import type { MiniGameStorage } from '../gameSave'
import type { SaveValue } from './types'
import { readValue, validSlot } from './types'

export interface SaveOptions {
  readonly storage: MiniGameStorage
  /** 业务和玩家的本地隔离键。 */
  readonly namespace: string
  readonly slots: readonly string[]
  readonly version: number
  /** 同步校验当前版本，非法存档应抛错，不要修改正在游玩的对象。 */
  validate: (data: string) => void
  /** 将指定的旧版本直接转换为当前版本，不可降级读取未来的存档。 */
  migrate?: (from: number, data: string) => string
}
export interface LocalSave {
  readonly generation: number
  readonly revision: number
  readonly scope: string
  readonly value: SaveValue | null
  readonly dirty: boolean
  readonly recovered: boolean
}
const empty: LocalSave = Object.freeze({ generation: 0, revision: 0, scope: '', value: null, dirty: false, recovered: false })

// 校验写入中断和存储损坏，不作为签名或防作弊依据。
function check(text: string) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  }
  return h >>> 0
}
function decode(raw: unknown, key: string): LocalSave | undefined {
  if (typeof raw !== 'string' || raw.length > 1048576) {
    return
  }
  const at = raw.indexOf(':')
  const body = raw.slice(at + 1)
  if (at < 1 || raw.slice(0, at) !== String(check(body))) {
    return
  }
  const r = JSON.parse(body)
  if (
    r?.schema !== 1
    || r.key !== key
    || !Number.isSafeInteger(r.generation)
    || r.generation < 1
    || !Number.isSafeInteger(r.revision)
    || r.revision < 0
    || typeof r.scope !== 'string'
    || (r.revision && !r.scope)
    || typeof r.dirty !== 'boolean'
  ) {
    throw new Error('Incompatible local save')
  }
  return Object.freeze({
    generation: r.generation,
    scope: r.scope,
    revision: r.revision,
    value: r.value === null ? null : readValue(r.value),
    dirty: r.dirty,
    recovered: false,
  })
}
export function createJournal({ namespace, slots, storage, version, validate, migrate }: SaveOptions) {
  const ids = new Set(slots)
  if (
    !/^[\w.-]{1,80}$/.test(namespace)
    || !ids.size
    || ids.size !== slots.length
    || slots.some(s => !validSlot(s))
    || !Number.isInteger(version)
    || version < 1
    || version > 2147483647
  ) {
    throw new RangeError('Invalid save options')
  }
  function current(input: SaveValue) {
    if (input.version > version || (input.version < version && !migrate)) {
      throw new RangeError('Unsupported save version')
    }
    const value = input.version === version ? input : readValue({ version, data: migrate!(input.version, input.data) })
    validate(value.data)
    return value
  }
  function keyOf(slot: string) {
    if (!ids.has(slot)) {
      throw new RangeError('Unknown save slot')
    }
    return `wevu.slot.${namespace}.${slot}`
  }
  const memory = new Map<string, { raw: unknown, state: LocalSave }>()
  function bank(key: string) {
    const raw = storage.get(key)
    if (raw === undefined || raw === null || raw === '') {
      return empty
    }
    const last = memory.get(key)
    if (last && last.raw === raw) {
      return last.state
    }
    const state = decode(raw, key)
    if (state) {
      memory.set(key, { raw, state })
    }
    return state
  }
  function latest(slot: string): LocalSave {
    const key = keyOf(slot)
    const a = bank(`${key}.0`)
    const b = bank(`${key}.1`)
    if (a && b) {
      return a.generation > b.generation ? a : b
    }
    const good = a ?? b
    if (!good?.generation) {
      throw new Error('Damaged save slot')
    }
    return Object.freeze({ ...good, recovered: true })
  }
  // 回退到较旧的副本后，再次提交可能复用原代次。异步操作必须比较完整基线。
  function unchanged(slot: string, base: LocalSave) {
    const r = latest(slot)
    return (
      r === base
      || (r.generation === base.generation
        && r.revision === base.revision
        && r.scope === base.scope
        && r.recovered === base.recovered
        && r.dirty === base.dirty
        && r.value?.version === base.value?.version
        && r.value?.data === base.value?.data)
    )
  }
  function commit(slot: string, base: LocalSave, change: Partial<Pick<LocalSave, 'scope' | 'revision' | 'value' | 'dirty'>>) {
    const generation = base.generation + 1
    if (!Number.isSafeInteger(generation) || !unchanged(slot, base)) {
      throw new Error('Save changed during operation')
    }
    const key = `${keyOf(slot)}.${generation % 2}`
    const state = Object.freeze({ ...base, ...change, generation, recovered: false })
    const body = JSON.stringify({ schema: 1, key, ...state })
    const raw = `${check(body)}:${body}`
    if (raw.length > 1048576) {
      throw new RangeError('Save too large')
    }
    storage.set(key, raw)
    if (storage.get(key) !== raw) {
      throw new Error('Save write failed')
    }
    memory.set(key, { raw, state })
    return state
  }
  const verified = new WeakSet<SaveValue>()
  function read(slot: string): LocalSave {
    const r = latest(slot)
    if (!r.value || verified.has(r.value)) {
      return r
    }
    const value = current(r.value)
    verified.add(value)
    return value === r.value ? r : commit(slot, r, { value, dirty: true })
  }
  function save(slot: string, data: string) {
    const r = read(slot)
    if (r.value?.data === data && !r.recovered) {
      return r
    }
    const value = current(readValue({ version, data }))
    verified.add(value)
    return commit(slot, r, { value, dirty: true })
  }
  function remove(slot: string) {
    const r = read(slot)
    return r.value ? commit(slot, r, { value: null, dirty: true }) : r
  }
  return { read, save, remove, current, commit, unchanged }
}
