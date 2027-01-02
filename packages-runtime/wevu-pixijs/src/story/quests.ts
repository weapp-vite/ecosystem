export type QuestStatus = 'locked' | 'available' | 'active' | 'ready' | 'claimed'

/** 前置任务全部领奖后才可接取；同一事件可同时推进不同任务。 */
export interface QuestDefinition {
  readonly id: string
  readonly title: string
  readonly requires: readonly string[]
  readonly goals: readonly { readonly event: string, readonly label: string, readonly count: number }[]
  readonly rewards: readonly { readonly item: string, readonly count: number }[]
}

/** 剧情标识区分大小写，以英文字母开头，最多 40 位；格式错误或使用保留名时抛出 TypeError。 */
export function storyId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z][\w-]{0,39}$/i.test(value) || value === 'constructor' || value === 'prototype') {
    throw new TypeError('Invalid story identifier')
  }
  return value
}

function uniqueId(value: unknown, seen: Set<string>) {
  const id = storyId(value)
  if (seen.has(id)) {
    throw new TypeError(`Duplicate quest identifier: ${id}`)
  }
  seen.add(id)
  return id
}

function label(value: unknown) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.length > 48) {
    throw new RangeError('Invalid quest title or label')
  }
  return text
}

function quantity(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 9999) {
    throw new RangeError('Invalid quest count')
  }
  return value
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Invalid quest record')
  }
  return value as Record<string, unknown>
}

function list<T>(input: unknown, min: number, max: number, parse: (entry: unknown) => T): readonly T[] {
  if (!Array.isArray(input) || input.length < min || input.length > max) {
    throw new RangeError(`Expected quest list of length ${min}..${max}`)
  }
  const result: T[] = []
  for (let i = 0; i < input.length; i++) {
    result.push(parse(input[i]))
  }
  return Object.freeze(result)
}

const checked = new WeakSet<readonly QuestDefinition[]>()

/**
 * 校验并冻结最多 48 个任务。每个任务含 1～8 个不同事件、0～8 种不同奖励，数量为 1～9999 的整数。
 * 标题和目标文字去除首尾空白后限 1～48 位。允许前向引用，拒绝重复、缺失或成环的依赖。
 */
export function readQuests(input: unknown): readonly QuestDefinition[] {
  if (Array.isArray(input) && checked.has(input)) {
    return input
  }
  const byId = new Map<string, QuestDefinition>()
  const quests = list(input, 0, 48, (entry) => {
    const source = record(entry)
    const id = storyId(source.id)
    if (byId.has(id)) {
      throw new TypeError(`Duplicate quest: ${id}`)
    }
    const dependencies = new Set<string>()
    const events = new Set<string>()
    const items = new Set<string>()
    const quest = Object.freeze({
      id,
      title: label(source.title),
      requires: list(source.requires, 0, 47, value => uniqueId(value, dependencies)),
      goals: list(source.goals, 1, 8, (value) => {
        const { event, label: text, count } = record(value)
        return Object.freeze({ event: uniqueId(event, events), label: label(text), count: quantity(count) })
      }),
      rewards: list(source.rewards, 0, 8, (value) => {
        const { item, count } = record(value)
        return Object.freeze({ item: uniqueId(item, items), count: quantity(count) })
      }),
    })
    byId.set(id, quest)
    return quest
  })

  const visiting = new Set<string>()
  const visited = new Set<string>()
  function visit(id: string) {
    if (visited.has(id)) {
      return
    }
    const quest = byId.get(id)
    if (!quest) {
      throw new RangeError(`Unknown prerequisite: ${id}`)
    }
    if (visiting.has(id)) {
      throw new RangeError(`Cyclic prerequisite: ${id}`)
    }
    visiting.add(id)
    quest.requires.forEach(visit)
    visiting.delete(id)
    visited.add(id)
  }
  for (const quest of quests) {
    visit(quest.id)
  }
  checked.add(quests)
  return quests
}

interface QuestState {
  definition: QuestDefinition
  progress?: Map<string, number>
  claimed: boolean
}

/**
 * 创建独立的任务日志。非法标识、未知任务或非 1～9999 整数的上报量均抛错，不修改状态。
 * 无效的状态转换和未推进目标的上报返回 false。未记录的合法事件或物品查询返回 0。
 */
export function createQuestLog(definitions: readonly QuestDefinition[]) {
  const states = new Map<string, QuestState>()
  for (const definition of readQuests(definitions)) {
    states.set(definition.id, { definition, claimed: false })
  }
  const items = new Map<string, number>()
  let inventory: QuestDefinition['rewards'] | undefined

  function state(id: string) {
    const quest = states.get(storyId(id))
    if (!quest) {
      throw new RangeError(`Unknown quest: ${id}`)
    }
    return quest
  }

  function status(id: string): QuestStatus {
    const { definition, progress, claimed } = state(id)
    if (claimed) {
      return 'claimed'
    }
    if (!progress) {
      return definition.requires.every(key => states.get(key)!.claimed) ? 'available' : 'locked'
    }
    return definition.goals.every(goal => progress.get(goal.event) === goal.count) ? 'ready' : 'active'
  }

  return Object.freeze({
    status,
    accept(id: string) {
      if (status(id) !== 'available') {
        return false
      }
      states.get(id)!.progress = new Map()
      return true
    },
    claim(id: string) {
      if (status(id) !== 'ready') {
        return false
      }
      const quest = states.get(id)!
      quest.claimed = true
      for (const { item, count } of quest.definition.rewards) {
        items.set(item, (items.get(item) ?? 0) + count)
        inventory = undefined
      }
      return true
    },
    report(event: string, count = 1) {
      storyId(event)
      quantity(count)
      let changed = false
      for (const { definition, progress, claimed } of states.values()) {
        if (!progress || claimed) {
          continue
        }
        const goal = definition.goals.find(target => target.event === event)
        const current = progress.get(event) ?? 0
        if (goal && current < goal.count) {
          progress.set(event, Math.min(goal.count, current + count))
          changed = true
        }
      }
      return changed
    },
    progress(id: string, event: string) {
      storyId(event)
      return state(id).progress?.get(event) ?? 0
    },
    amount(item: string) {
      return items.get(storyId(item)) ?? 0
    },
    /** 按物品首次获得的顺序返回只读快照，后续领奖不会改变旧快照。 */
    get inventory() {
      return inventory ??= Object.freeze(Array.from(items, ([item, count]) => Object.freeze({ item, count })))
    },
  })
}
