/** 玩法数据版本与其序列化内容。空槽和已删除的记录使用 null。 */
export interface SaveValue {
  readonly version: number
  readonly data: string
}

export interface SaveSnapshot {
  readonly revision: number
  readonly value: SaveValue | null
}

/** scope 是服务与账号的稳定组合，不能使用登录凭据。写入时必须原子校验 expected。 */
export interface SaveCloud {
  readonly scope: string
  read: (slot: string) => Promise<SaveSnapshot>
  write: (slot: string, expected: number, value: SaveValue | null) => Promise<{ ok: boolean, record: SaveSnapshot }>
}

export function readValue(raw: unknown): SaveValue {
  const value = raw as Partial<SaveValue> | null
  if (
    !value
    || typeof value.version !== 'number'
    || !Number.isInteger(value.version)
    || value.version < 1
    || value.version > 2147483647
    || typeof value.data !== 'string'
    || !value.data
    || value.data.length > 120000
    || Object.keys(value).length !== 2
  ) {
    throw new TypeError('Invalid save value')
  }
  return Object.freeze({ version: value.version, data: value.data })
}

export function readSaveSnapshot(raw: unknown): SaveSnapshot {
  const snapshot = raw as Partial<SaveSnapshot> | null
  if (
    !snapshot
    || typeof snapshot.revision !== 'number'
    || !Number.isSafeInteger(snapshot.revision)
    || snapshot.revision < 0
    || (!snapshot.revision && snapshot.value !== null)
    || Object.keys(snapshot).length !== 2
  ) {
    throw new TypeError('Invalid save snapshot')
  }
  return Object.freeze({ revision: snapshot.revision, value: snapshot.value === null ? null : readValue(snapshot.value) })
}

export function validSlot(slot: string): boolean {
  return typeof slot === 'string' && slot !== 'session' && /^[\w-]{1,40}$/.test(slot)
}
