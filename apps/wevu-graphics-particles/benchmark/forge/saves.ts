import type { MiniGameStorage, SaveCloud, SaveResolution, SaveSyncResult, SaveValue } from '@wevu/pixijs/save'
import type { createExpedition } from './expedition.ts'
import { createProgression } from '@wevu/pixijs/progression'
import { createSaveSlots } from '@wevu/pixijs/save'

const names = ['dawn', 'dusk', 'night']
const activeKey = 'wevu.forge.active'
const legacyKey = 'wevu.forge.v1'
const encode = (role: string, auto: boolean) => JSON.stringify({ role, auto })

/** 档案只记录已结算的角色和出战偏好，不把进行中的战斗当作已领取奖励。 */
export function createArchive(game: ReturnType<typeof createExpedition>, guild: unknown, storage: MiniGameStorage) {
  const preview = createProgression(guild)
  const fresh = preview.save()
  const labels = new WeakMap<SaveValue, string>()
  function decode(data: string) {
    const entry = JSON.parse(data)
    if (typeof entry?.role !== 'string' || typeof entry.auto !== 'boolean') {
      throw new TypeError('无效的远征存档')
    }
    preview.restore(entry.role)
    return { role: entry.role as string, auto: entry.auto as boolean }
  }
  const slots = createSaveSlots({
    storage,
    namespace: 'forge',
    slots: names,
    version: 2,
    validate: decode,
    migrate(from, data) {
      if (from !== 1) {
        throw new Error('未知的存档版本')
      }
      return encode(data, true)
    },
  })
  let selected = 0
  let unsaved = false
  let connected: SaveCloud | undefined
  let clash: Extract<SaveSyncResult, { status: 'conflict' }> | undefined
  let busy = false
  function available() {
    if (game.phase === 'fight' || game.phase === 'victory') {
      throw new Error('请先完成远征并领取奖励')
    }
    if (busy) {
      throw new Error('请等待同步完成')
    }
    if (unsaved) {
      throw new Error('进度未落盘，请先重试保存')
    }
  }
  function describe(value: SaveValue | null) {
    if (!value) {
      return '空档'
    }
    let label = labels.get(value)
    if (!label) {
      decode(value.data)
      label = `Lv.${preview.level} · ${preview.wins} 胜 · ${preview.gold} 金`
      labels.set(value, label)
    }
    return label
  }
  function info() {
    const rows = names.map((id, i) => {
      try {
        const snap = slots.read(id)
        return {
          id,
          i,
          summary: describe(snap.value),
          empty: !snap.value,
          unused: snap.generation === 0,
          status: snap.recovered ? '已恢复副本' : snap.dirty ? '待同步' : snap.revision ? `上次同步 r${snap.revision}` : '未绑定',
          damaged: false,
        }
      }
      catch {
        return { id, i, summary: '不可读取', empty: false, unused: false, status: '原档保留', damaged: true }
      }
    })
    return {
      rows,
      selected,
      unsaved,
      busy,
      online: !!connected,
      conflict: clash
        ? {
            local: describe(clash.local.value),
            cloud: describe(clash.remote.value),
            revision: clash.remote.revision,
            copy: clash.local.value ? rows.findIndex(r => r.unused && r.i !== selected) : -1,
          }
        : null,
    }
  }
  function apply(value: SaveValue | null) {
    const { role, auto } = value ? decode(value.data) : { role: fresh, auto: true }
    game.restore(role)
    if (game.report().automatic !== auto) {
      game.control()
    }
  }
  function use(i: number) {
    available()
    const slot = names[i]!
    const state = slots.read(slot)
    storage.set(activeKey, slot)
    if (storage.get(activeKey) !== slot) {
      throw new Error('未能保存槽位选择')
    }
    selected = i
    clash = undefined
    apply(state.value)
    return state.recovered ? '主档损坏，已恢复上次副本。' : state.value ? '已继续远征进度。' : '新角色将在首次结算后自动保存。'
  }
  function start() {
    const id = storage.get(activeKey)
    selected = typeof id === 'string' ? Math.max(0, names.indexOf(id)) : 0
    if (selected === 0 && !slots.read(names[0]!).generation) {
      const legacy = storage.get(legacyKey)
      if (typeof legacy === 'string' && legacy) {
        slots.save(names[0]!, encode(legacy, true))
        apply(slots.read(names[selected]!).value)
        return '旧版角色已迁入 01，原档保留。'
      }
    }
    const current = slots.read(names[selected]!)
    apply(current.value)
    return current.recovered ? '主档损坏，已恢复上次副本。' : ''
  }
  function save() {
    if (game.phase === 'fight' || busy) {
      throw new Error('当前无法保存')
    }
    unsaved = true
    clash = undefined
    slots.save(names[selected]!, encode(game.save(), game.report().automatic))
    unsaved = false
  }
  async function sync(choice?: SaveResolution) {
    available()
    if (!connected) {
      throw new Error('请先连接存档服务')
    }
    if (choice && !clash) {
      throw new Error('两端版本已变化，请重新同步')
    }
    busy = true
    try {
      const result = choice ? await clash!.resolve(choice) : await slots.sync(names[selected]!, connected)
      clash = result.status === 'conflict' ? result : undefined
      if (result.status === 'conflict') {
        return '同一槽位在两端都有更改，请选择保留方式。'
      }
      if (result.status === 'downloaded') {
        apply(result.local.value)
      }
      return result.status === 'uploaded' ? '已上传进度。' : result.status === 'downloaded' ? '已采用云端进度。' : '两端一致。'
    }
    finally {
      busy = false
    }
  }
  return {
    start,
    info,
    save,
    use,
    sync,
    connect(cloud?: SaveCloud) {
      if (busy) {
        throw new Error('请等待同步完成')
      }
      connected = cloud
      clash = undefined
    },
    restore(text: string) {
      available()
      const src = JSON.parse(text)
      const data = src?.kind === 'wevu-progress-save' ? encode(text, true) : src?.version === 2 ? src.data : undefined
      if (typeof data !== 'string') {
        throw new TypeError('请提供角色或远征存档')
      }
      const state = slots.save(names[selected]!, data)
      clash = undefined
      apply(state.value)
    },
    export() {
      return JSON.stringify({ version: 2, data: encode(game.save(), game.report().automatic) })
    },
    clear() {
      available()
      slots.remove(names[selected]!)
      clash = undefined
      apply(null)
    },
  }
}
