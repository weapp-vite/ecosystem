import { maxArchive } from './denseArchive.ts'

// 微信单键限 1 MiB；轮换写入两个槽位，最后一次小写入才切换当前版本。
const chunk = 256 * 1024
const prefix = 'wevu.dense.replay.v1'
type Storage = Pick<typeof wx, 'getStorageSync' | 'setStorageSync' | 'removeStorageSync'>

export function saveRecording(storage: Storage, code: string) {
  if (!code || code.length > maxArchive) {
    throw new Error('录制大小无效')
  }
  const previous = storage.getStorageSync(prefix)
  const slot = previous?.slot === 1 ? 0 : 1
  const key = `${prefix}.${slot}.`
  const pieces = Math.ceil(code.length / chunk)
  for (let i = 0; i < pieces; i++) {
    const piece = code.slice(i * chunk, (i + 1) * chunk)
    storage.setStorageSync(key + i, piece)
    if (storage.getStorageSync(key + i) !== piece) {
      throw new Error('本地写入校验失败')
    }
  }
  storage.setStorageSync(prefix, { slot, length: code.length })
  // 宿主可能因配额或持久化失败而没有切换索引。确认回读后才能回收原存档。
  const current = storage.getStorageSync(prefix)
  if (current?.slot !== slot || current.length !== code.length) {
    throw new Error('本地存档索引写入失败')
  }
  if (previous?.slot === 1 - slot) {
    for (let i = 0; i < Math.min(previous.length, maxArchive) / chunk; i++) {
      storage.removeStorageSync(`${prefix}.${previous.slot}.${i}`)
    }
  }
}

export function loadRecording(storage: Storage) {
  const header = storage.getStorageSync(prefix)
  if (!header) {
    throw new Error('尚未保存本地录制')
  }
  if ((header.slot !== 0 && header.slot !== 1) || !Number.isInteger(header.length) || header.length <= 0 || header.length > maxArchive) {
    throw new Error('本地录制索引损坏')
  }
  let code = ''
  for (let i = 0; i < header.length / chunk; i++) {
    const piece = storage.getStorageSync(`${prefix}.${header.slot}.${i}`)
    if (typeof piece !== 'string' || piece.length !== Math.min(chunk, header.length - i * chunk)) {
      throw new Error('本地录制不完整')
    }
    code += piece
  }
  return code
}
