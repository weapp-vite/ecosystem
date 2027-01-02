import type { CombatStats } from '../combat/types'
import type { Cost, ItemDefinition, ItemStack, ProgressionProject, StatBonus, Talent } from './types'
import { combatLimits } from '../combat/types'

const valid = new WeakSet<ProgressionProject>()
const limit = 262144
const amount = 1_000_000_000
const statKeys = Object.keys(combatLimits) as (keyof CombatStats)[]

function check(ok: boolean, field: string): asserts ok {
  if (!ok) {
    throw new TypeError(`Invalid progression ${field}`)
  }
}

function own(value: object, key: string) {
  return Object.prototype.hasOwnProperty.call(value, key)
}

/** 只接受自有数据字段，避免执行访问器或读取继承值。 */
function record(value: object, required: readonly string[], field: string, optional: readonly string[] = []) {
  check(value !== null && typeof value === 'object' && !Array.isArray(value), field)
  const proto = Object.getPrototypeOf(value)
  check(proto === Object.prototype || proto === null, field)
  for (const key of Reflect.ownKeys(value)) {
    check(typeof key === 'string' && (required.includes(key) || optional.includes(key)), field)
    check('value' in Object.getOwnPropertyDescriptor(value, key)!, field)
  }
  check(
    required.every(key => own(value, key)),
    field,
  )
}

function list<T, R>(items: readonly T[], min: number, max: number, field: string, read: (item: T) => R): readonly R[] {
  if (!Array.isArray(items) || items.length < min || items.length > max) {
    throw new RangeError(`Expected ${min}–${max} progression ${field}`)
  }
  check(Object.getPrototypeOf(items) === Array.prototype && Reflect.ownKeys(items).length === items.length + 1, field)
  const result: R[] = []
  for (let i = 0; i < items.length; i++) {
    const entry = Object.getOwnPropertyDescriptor(items, i)
    check(!!entry && 'value' in entry, field)
    result.push(read(entry.value))
  }
  return Object.freeze(result)
}

function integer(value: number, min: number, max: number, field: string) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`Invalid progression ${field}: expected ${min}–${max}`)
  }
  return value
}

/** 校验成长素材与存档共用的标识符。 */
export function progressionId(value: unknown): string {
  check(typeof value === 'string' && /^[a-z][\w-]{0,39}$/i.test(value) && value !== 'constructor' && value !== 'prototype', 'id')
  return value
}

function name(value: string) {
  check(typeof value === 'string' && value.length < limit, 'name')
  const text = value.trim()
  check(text.length > 0 && text.length <= 40, 'name')
  return text
}

function identity(value: { id: string, name: string }) {
  return { id: progressionId(value.id), name: name(value.name) }
}

function index<K extends string, T extends Record<K, string>>(values: readonly T[], key: K, field: string) {
  const result = new Map<string, T>()
  for (const value of values) {
    const id = value[key]
    check(!result.has(id), `duplicate ${field}`)
    result.set(id, value)
  }
  return result
}

function bonus(value: StatBonus): StatBonus {
  record(value, [], 'bonus', statKeys)
  const result: Partial<Record<keyof CombatStats, number>> = {}
  for (const key of statKeys) {
    if (own(value, key)) {
      result[key] = integer(value[key]!, -10000, 10000, key)
    }
  }
  return Object.freeze(result)
}

function validateTalents(talents: readonly Talent[]) {
  const byId = index(talents, 'id', 'talent')
  const visiting = new Set<string>()
  const done = new Set<string>()
  function visit(talent: Talent) {
    if (done.has(talent.id)) {
      return
    }
    check(!visiting.has(talent.id), 'cyclic talent requirements')
    visiting.add(talent.id)
    for (const requirement of talent.requires) {
      const parent = byId.get(requirement.id)
      check(!!parent && requirement.rank <= parent.ranks.length, 'talent requirement')
      visit(parent)
    }
    visiting.delete(talent.id)
    done.add(talent.id)
  }
  talents.forEach(visit)
}

function itemDefinition(value: ItemDefinition): ItemDefinition {
  record(value, ['id', 'name', 'capacity'], 'item', ['buy', 'sell', 'stock'])
  const capacity = integer(value.capacity, 1, amount, 'capacity')
  const buy = own(value, 'buy') ? integer(value.buy!, 1, amount, 'buy') : undefined
  const sell = own(value, 'sell') ? integer(value.sell!, 1, buy ?? amount, 'sell') : undefined
  const stock = own(value, 'stock') ? integer(value.stock!, 0, amount, 'stock') : undefined
  check(stock === undefined || buy !== undefined, 'stock without buy price')
  return Object.freeze({
    ...identity(value),
    capacity,
    ...(buy !== undefined && { buy }),
    ...(sell !== undefined && { sell }),
    ...(stock !== undefined && { stock }),
  })
}

/** 读取版本化成长与经济素材；只复用本入口已校验并深冻结的副本。 */
export function readProgressionProject(input: unknown): ProgressionProject {
  if (typeof input === 'string' && input.length >= limit) {
    throw new RangeError('Progression data too large')
  }
  const source: ProgressionProject = typeof input === 'string' ? JSON.parse(input) : (input as ProgressionProject)
  if (valid.has(source)) {
    return source
  }
  record(
    source,
    ['kind', 'version', 'id', 'seed', 'initial', 'levels', 'talents', 'items', 'recipes', 'enhancements', 'loot'],
    'project',
  )
  check(source.kind === 'wevu-progression' && source.version === 1, 'project version')
  const id = progressionId(source.id)
  const seed = integer(source.seed, 0, 0xFFFFFFFF, 'seed')
  let previous = -1
  const levels = list(source.levels, 1, 100, 'levels', (step) => {
    record(step, ['xp', 'points', 'bonus'], 'level')
    const xp = integer(step.xp, previous + 1, previous === -1 ? 0 : amount, 'xp')
    previous = xp
    return Object.freeze({ xp, points: integer(step.points, 0, 99, 'points'), bonus: bonus(step.bonus) })
  })
  const level = (value: number) => integer(value, 1, levels.length, 'level')
  const talents = list(source.talents, 0, 64, 'talents', (talent) => {
    record(talent, ['id', 'name', 'level', 'requires', 'ranks'], 'talent')
    const requires = list(talent.requires, 0, 63, 'requirements', (req) => {
      record(req, ['id', 'rank'], 'requirement')
      return Object.freeze({ id: progressionId(req.id), rank: integer(req.rank, 1, 20, 'rank') })
    })
    index(requires, 'id', 'requirement')
    const ranks = list(talent.ranks, 1, 20, 'talent ranks', (rank) => {
      record(rank, ['cost', 'bonus'], 'talent rank')
      return Object.freeze({ cost: integer(rank.cost, 1, 99, 'points cost'), bonus: bonus(rank.bonus) })
    })
    return Object.freeze({ ...identity(talent), level: level(talent.level), requires, ranks })
  })
  validateTalents(talents)

  const items = list(source.items, 0, 128, 'items', itemDefinition)
  const catalog = index(items, 'id', 'item')
  function reference(value: string) {
    check(catalog.has(progressionId(value)), 'item reference')
    return value
  }
  function stack(value: ItemStack) {
    record(value, ['item', 'count'], 'stack')
    return Object.freeze({ item: reference(value.item), count: integer(value.count, 1, amount, 'count') })
  }
  function stacks(values: readonly ItemStack[]) {
    const result = list(values, 0, 128, 'stacks', stack)
    index(result, 'item', 'stack')
    return result
  }
  function cost(value: Cost, initial = false) {
    record(value, ['gold', 'items'], 'cost')
    const gold = integer(value.gold, 0, amount, 'gold')
    const materials = stacks(value.items)
    if (initial) {
      check(
        materials.every(entry => entry.count <= catalog.get(entry.item)!.capacity),
        'initial capacity',
      )
    }
    else {
      check(gold > 0 || materials.length > 0, 'empty cost')
    }
    return Object.freeze({ gold, items: materials })
  }
  const initial = cost(source.initial, true)
  const recipes = list(source.recipes, 0, 96, 'recipes', (recipe) => {
    record(recipe, ['id', 'name', 'level', 'cost', 'output'], 'recipe')
    return Object.freeze({ ...identity(recipe), level: level(recipe.level), cost: cost(recipe.cost), output: stack(recipe.output) })
  })
  index(recipes, 'id', 'recipe')
  const enhancements = list(source.enhancements, 0, 48, 'enhancements', (entry) => {
    record(entry, ['gear', 'name', 'ranks'], 'enhancement')
    const ranks = list(entry.ranks, 1, 20, 'enhancement ranks', (rank) => {
      record(rank, ['level', 'cost', 'bonus'], 'enhancement rank')
      return Object.freeze({ level: level(rank.level), cost: cost(rank.cost), bonus: bonus(rank.bonus) })
    })
    return Object.freeze({ gear: progressionId(entry.gear), name: name(entry.name), ranks })
  })
  index(enhancements, 'gear', 'gear')
  const loot = list(source.loot, 0, 48, 'loot tables', (table) => {
    record(table, ['id', 'name', 'xp', 'gold', 'guaranteed', 'rolls', 'pool'], 'loot table')
    const xp = integer(table.xp, 0, amount, 'loot xp')
    const gold = integer(table.gold, 0, amount, 'loot gold')
    const rolls = integer(table.rolls, 0, 32, 'rolls')
    const pool = list(table.pool, rolls > 0 ? 1 : 0, 64, 'pool', (entry) => {
      record(entry, ['item', 'weight', 'min', 'max'], 'pool entry')
      const min = integer(entry.min, 1, amount, 'min')
      const max = integer(entry.max, min, amount, 'max')
      return Object.freeze({ item: reference(entry.item), weight: integer(entry.weight, 1, 1_000_000, 'weight'), min, max })
    })
    index(pool, 'item', 'pool item')
    return Object.freeze({ ...identity(table), xp, gold, guaranteed: stacks(table.guaranteed), rolls, pool })
  })
  index(loot, 'id', 'loot table')
  const project: ProgressionProject = Object.freeze({
    kind: source.kind,
    version: source.version,
    id,
    seed,
    initial,
    levels,
    talents,
    items,
    recipes,
    enhancements,
    loot,
  })
  check(JSON.stringify(project).length < limit, 'project size')
  valid.add(project)
  return project
}
