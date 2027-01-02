import type { LocalSave, SaveOptions } from './journal'
import type { SaveCloud, SaveSnapshot, SaveValue } from './types'
import { createJournal } from './journal'
import { readSaveSnapshot } from './types'

export type SaveResolution = 'local' | 'cloud' | { copyTo: string }
export type SaveSyncResult
  = | {
    readonly status: 'uploaded' | 'downloaded' | 'unchanged'
    readonly local: LocalSave
  }
  | {
    readonly status: 'conflict'
    readonly local: LocalSave
    readonly remote: SaveSnapshot
    /** 选择后仍会重新确认两端版本；copyTo 先将本地分支另存至空槽。 */
    resolve: (choice: SaveResolution) => Promise<SaveSyncResult>
  }
function same(a: SaveValue | null, b: SaveValue | null) {
  return a?.data === b?.data && a?.version === b?.version
}
/** 本地先落盘，持久化最后一次确认的云端修订号。一个槽只允许绑定同一服务和账号。 */
export function createSaveSlots(options: SaveOptions) {
  const journal = createJournal(options)
  const { read, save, remove, commit } = journal
  const pending = new Set<string>()
  async function exclusive(slot: string, operation: () => Promise<SaveSyncResult>) {
    if (pending.has(slot)) {
      throw new Error('Save sync already running')
    }
    pending.add(slot)
    try {
      return await operation()
    }
    finally {
      pending.delete(slot)
    }
  }
  function sync(slot: string, cloud: SaveCloud) {
    return exclusive(slot, async () => {
      let local = read(slot)
      const scope = cloud.scope
      if (typeof scope !== 'string' || !scope || scope.length > 512 || (local.scope && local.scope !== scope)) {
        throw new Error('Different save account')
      }
      function guard() {
        if (!journal.unchanged(slot, local) || scope !== cloud.scope) {
          throw new Error('Save changed during operation')
        }
      }
      function remoteSnapshot(raw: unknown): SaveSnapshot {
        const record = readSaveSnapshot(raw)
        if (record.revision < local.revision) {
          throw new Error('Cloud revision moved backwards')
        }
        return record
      }
      function accept(remote: SaveSnapshot, status: 'uploaded' | 'downloaded' | 'unchanged'): SaveSyncResult {
        const value = remote.value && journal.current(remote.value)
        const dirty = value !== remote.value
        if (remote.revision === local.revision && local.dirty === dirty && same(value, local.value) && !local.recovered) {
          return { status, local }
        }
        return { status, local: commit(slot, local, { revision: remote.revision, value, dirty, scope }) }
      }
      async function reconcile(remote: SaveSnapshot, upload: boolean): Promise<SaveSyncResult> {
        if (upload) {
          if (!local.scope) {
            // 回包丢失也要保留账号归属。换号后不重发这次写入。
            local = commit(slot, local, { scope })
          }
          const expected = remote.revision
          const result = await cloud.write(slot, expected, local.value)
          guard()
          remote = remoteSnapshot(result.record)
          if (result.ok) {
            if (remote.revision !== expected + 1 || !same(local.value, remote.value)) {
              throw new Error('Invalid cloud confirmation')
            }
            return accept(remote, 'uploaded')
          }
          if (remote.revision <= expected) {
            throw new Error('Invalid cloud conflict')
          }
        }
        if (same(local.value, remote.value)) {
          return accept(remote, 'unchanged')
        }
        const preview = remote.value && journal.current(remote.value)
        return {
          status: 'conflict',
          local,
          remote: Object.freeze({ revision: remote.revision, value: preview }),
          resolve(choice) {
            return exclusive(slot, async () => {
              guard()
              const latest = remoteSnapshot(await cloud.read(slot))
              guard()
              if (latest.revision !== remote.revision || !same(remote.value, latest.value)) {
                return reconcile(latest, false)
              }
              if (choice === 'local') {
                return reconcile(latest, true)
              }
              if (choice !== 'cloud') {
                if (!local.value || !choice || typeof choice !== 'object' || read(choice.copyTo).generation !== 0) {
                  throw new Error('Select an unused slot')
                }
                save(choice.copyTo, local.value.data)
              }
              return accept(remote, 'downloaded')
            })
          },
        }
      }
      const remote = remoteSnapshot(await cloud.read(slot))
      guard()
      if (same(remote.value, local.value)) {
        return accept(remote, 'unchanged')
      }
      if (!local.dirty) {
        return accept(remote, 'downloaded')
      }
      return reconcile(remote, remote.revision === local.revision)
    })
  }
  return { read, save, remove, sync }
}
