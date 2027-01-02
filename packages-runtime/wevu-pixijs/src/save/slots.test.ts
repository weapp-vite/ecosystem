import type { SaveCloud, SaveSnapshot } from './types'
import { describe, expect, it } from 'vitest'
import { createSaveSlots } from './slots'

function local() {
  const memory = new Map<string, unknown>()
  const storage = {
    get: (key: string) => memory.get(key),
    set: (key: string, v: unknown) => {
      memory.set(key, v)
    },
    remove: (key: string) => {
      memory.delete(key)
    },
  }
  const options = {
    storage,
    slots: ['red', 'blue'],
    version: 1,
    namespace: 'journey',
    validate(data: string) {
      if (!/^level [1-9]$/.test(data)) {
        throw new Error('Invalid level')
      }
    },
  }
  return { options, memory, book: createSaveSlots(options) }
}
const remote = (revision: number, data: string): SaveSnapshot => ({ revision, value: { data, version: 1 } })
async function noWrite(): Promise<never> {
  throw new Error('unexpected upload')
}

describe('save journal', () => {
  it('recovers the previous verified bank on a partial write, not a fresh empty game', () => {
    const { book, memory, options } = local()
    book.save('red', 'level 2')
    book.save('blue', 'level 3')
    const fresh = createSaveSlots({
      ...options,
      storage: {
        ...options.storage,
        set(key) {
          memory.set(key, 'partial')
        },
      },
    })
    expect(() => fresh.save('red', 'level 5')).toThrow('write failed')
    const restarted = createSaveSlots(options)
    expect(restarted.read('red')).toMatchObject({ value: { data: 'level 2' }, recovered: true })
    restarted.save('red', 'level 7')
    expect(book.read('red')).toMatchObject({ value: { data: 'level 7' }, recovered: false })
    expect(book.read('blue').value?.data).toBe('level 3')
  })
  it('refuses failed migrations and downgrade writes and persists the first successful upgrade once', () => {
    const { options, book, memory } = local()
    book.save('red', 'level 1')
    const old = new Map(memory)
    const invalid = createSaveSlots({ ...options, version: 2, migrate: () => 'broken' })
    expect(() => invalid.read('red')).toThrow('Invalid level')
    expect(memory).toEqual(old)
    const next = {
      ...options,
      version: 2,
      migrate: (from: number, data: string) => `${from}:${data}`,
      validate(s: string) {
        if (s !== '1:level 1') {
          throw new Error('bad')
        }
      },
    }
    const upgraded = createSaveSlots(next).read('red')
    expect(upgraded).toMatchObject({ value: { data: '1:level 1', version: 2 }, dirty: true })
    expect(() => book.save('red', 'level 2')).toThrow('Unsupported')
    expect(createSaveSlots(next).read('red')).toEqual(upgraded)
  })
  it('will not apply an outstanding download after a local save or start two writers for one slot', async () => {
    const { book } = local()
    const cloud = { scope: 'userA', read: async () => remote(1, 'level 3'), write: noWrite }
    const download = book.sync('red', cloud)
    const collision = book.sync('red', cloud)
    book.save('red', 'level 2')
    await expect(download).rejects.toThrow('changed')
    await expect(collision).rejects.toThrow('running')
    expect(book.read('red').value?.data).toBe('level 2')
  })
  it('keeps offline edits on a lost acknowledgement and reconciles them without a duplicate upload', async () => {
    const { book, options } = local()
    let state: SaveSnapshot = { revision: 0, value: null }
    const cloud: SaveCloud = {
      scope: 'one',
      read: async () => state,
      async write(_, expected, value) {
        state = { revision: expected + 1, value }
        throw new Error('offline')
      },
    }
    book.save('red', 'level 5')
    await expect(book.sync('red', cloud)).rejects.toThrow('offline')
    const next = createSaveSlots(options)
    expect(next.read('red')).toMatchObject({ dirty: true, scope: 'one' })
    await expect(next.sync('red', { ...cloud, scope: 'guest' })).rejects.toThrow('Different')
    expect(await next.sync('red', cloud)).toMatchObject({ status: 'unchanged', local: { revision: 1, dirty: false } })
    await expect(next.sync('red', { ...cloud, read: async () => ({ revision: 0, value: null }) })).rejects.toThrow('backwards')
    expect(next.read('red').value?.data).toBe('level 5')
  })
  it('requires a new choice for either a newer server version or a changed device save', async () => {
    const { book } = local()
    let state = remote(2, 'level 6')
    const cloud = { scope: 'one', read: async () => state, write: noWrite }
    book.save('red', 'level 3')
    book.save('blue', 'level 1')
    const pair = await book.sync('red', cloud)
    if (pair.status !== 'conflict') {
      throw new Error('missing conflict')
    }
    await expect(pair.resolve({ copyTo: 'blue' })).rejects.toThrow('unused')
    state = remote(3, 'level 8')
    expect(await pair.resolve('local')).toMatchObject({ status: 'conflict', remote: { revision: 3 } })
    book.save('red', 'level 9')
    await expect(pair.resolve('cloud')).rejects.toThrow('changed')
    expect(book.read('red').value?.data).toBe('level 9')
    expect(book.read('blue').value?.data).toBe('level 1')
  })
  it('rejects incompatible game data before it can replace a good local record', async () => {
    const { book } = local()
    const cloud = { scope: 'one', read: async () => remote(1, 'level 3'), write: noWrite }
    await book.sync('blue', cloud)
    await expect(book.sync('blue', { ...cloud, read: async () => remote(2, 'bad') })).rejects.toThrow('Invalid level')
    expect(book.read('blue').value?.data).toBe('level 3')
  })
})

it('回退后复用同一代次时，迟到的云端下载也不能覆盖新角色', async () => {
  const { book, memory, options } = local()
  const cloud: SaveCloud = { scope: 'adventure', read: async () => remote(1, 'level 2'), write: noWrite }
  await book.sync('red', cloud)
  const before = new Map(memory)
  await book.sync('red', { ...cloud, read: async () => remote(2, 'level 4') })
  const request = book.sync('red', { ...cloud, read: async () => remote(3, 'level 5') })
  for (const [key, value] of memory) {
    if (before.get(key) !== value) {
      memory.set(key, 'torn')
    }
  }
  const next = createSaveSlots(options)
  expect(next.read('red')).toMatchObject({ recovered: true, value: { data: 'level 2' } })
  next.save('red', 'level 9')
  await expect(request).rejects.toThrow('changed')
  expect(createSaveSlots(options).read('red')).toMatchObject({ dirty: true, value: { data: 'level 9' } })
})
