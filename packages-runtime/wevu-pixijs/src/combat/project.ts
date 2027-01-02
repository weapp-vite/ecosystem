import type { CombatAura, CombatEffect, CombatFighter, CombatGear, CombatProject, CombatSkill, CombatStats } from './types'
import { combatLimits } from './types'

const valid = new WeakSet<CombatProject>()
const limit = 262144
const statKeys = Object.keys(combatLimits) as (keyof CombatStats)[]

function check(ok: boolean, field: string): asserts ok {
  if (!ok) {
    throw new TypeError(`Invalid combat ${field}`)
  }
}

/** 仅接受数据字段，不读取访问器或继承的素材。 */
function record(value: object, keys: readonly string[], field: string) {
  check(value !== null && typeof value === 'object', field)
  const proto = Object.getPrototypeOf(value)
  check(proto === Object.prototype || proto === null, field)
  for (const key of Reflect.ownKeys(value)) {
    check(typeof key === 'string' && keys.includes(key) && 'value' in Object.getOwnPropertyDescriptor(value, key)!, field)
  }
}

function list<T, R>(items: readonly T[], min: number, max: number, field: string, read: (item: T, index: number) => R): readonly R[] {
  if (!Array.isArray(items) || items.length < min || items.length > max) {
    throw new RangeError(`Expected ${min}–${max} combat ${field}`)
  }
  const result: R[] = []
  for (let i = 0; i < items.length; i++) {
    const entry = Object.getOwnPropertyDescriptor(items, i)
    check(!!entry && 'value' in entry, field)
    result.push(read(entry.value, i))
  }
  return Object.freeze(result)
}

function integer(value: number, min: number, max: number, field: string) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`Invalid combat ${field}: expected ${min}–${max}`)
  }
  return value
}

function id(value: string) {
  check(typeof value === 'string' && /^[a-z][\w-]{0,39}$/i.test(value) && value !== 'constructor' && value !== 'prototype', 'id')
  return value
}

function identity(item: { id: string, name: string }) {
  check(typeof item.name === 'string' && item.name.length <= limit, 'name')
  const name = item.name.trim()
  check(name.length > 0 && name.length <= 40, 'name')
  return { id: id(item.id), name }
}

function stats(input: CombatStats, partial: false): CombatStats
function stats(input: Partial<CombatStats>, partial: true): Partial<CombatStats>
function stats(input: Partial<CombatStats>, partial: boolean) {
  record(input, statKeys, 'stats')
  const result: Partial<Record<keyof CombatStats, number>> = {}
  for (const key of statKeys) {
    if (partial && !Object.prototype.hasOwnProperty.call(input, key)) {
      continue
    }
    const [min, max] = combatLimits[key]
    result[key] = integer(input[key]!, partial ? -100000 : min, partial ? 100000 : max, key)
  }
  return Object.freeze(result)
}

function aura(item: CombatAura): CombatAura {
  record(item, ['id', 'name', 'duration', 'maxStacks', 'stats', 'stun', 'shield', 'pulse'], 'aura')
  const duration = integer(item.duration, 1, 3600, 'duration')
  check(item.stun === undefined || typeof item.stun === 'boolean', 'stun')
  const { pulse } = item
  if (pulse !== undefined) {
    record(pulse, ['kind', 'every', 'amount'], 'pulse')
    check(pulse.kind === 'damage' || pulse.kind === 'heal', 'pulse kind')
    integer(pulse.every, 1, duration, 'pulse every')
    integer(pulse.amount, 1, 1000000, 'pulse amount')
  }
  return Object.freeze({
    ...identity(item),
    duration,
    maxStacks: integer(item.maxStacks, 1, 32, 'maxStacks'),
    stats: stats(item.stats, true),
    ...(item.stun !== undefined && { stun: item.stun }),
    ...(item.shield !== undefined && { shield: integer(item.shield, 1, 1000000, 'shield') }),
    ...(pulse && { pulse: Object.freeze({ kind: pulse.kind, every: pulse.every, amount: pulse.amount }) }),
  })
}

function effect(item: CombatEffect, auras: ReadonlyMap<string, CombatAura>): CombatEffect {
  record(item, ['kind', 'power', 'flat', 'id'], 'effect')
  switch (item.kind) {
    case 'damage':
    case 'heal':
      check(!('id' in item), 'effect')
      return Object.freeze({ kind: item.kind, power: integer(item.power, 0, 5000, 'power'), flat: integer(item.flat, 0, 1000000, 'flat') })
    case 'aura':
      check(!('power' in item) && !('flat' in item) && auras.has(id(item.id)), 'aura reference')
      return Object.freeze({ kind: item.kind, id: item.id })
    case 'interrupt':
      check(Reflect.ownKeys(item).length === 1, 'interrupt effect')
      return Object.freeze({ kind: item.kind })
    default:
      throw new TypeError('Invalid combat effect kind')
  }
}

function skill(item: CombatSkill, auras: ReadonlyMap<string, CombatAura>): CombatSkill {
  record(item, ['id', 'name', 'target', 'cost', 'cooldown', 'windup', 'recovery', 'hits', 'combo'], 'skill')
  check(['enemy', 'enemies', 'ally', 'self'].includes(item.target), 'target')
  const windup = integer(item.windup, 0, 1200, 'windup')
  let previous = windup
  const hits = list(item.hits, 1, 12, 'hits', (hit, index) => {
    record(hit, ['at', 'effects'], 'hit')
    const at = integer(hit.at, 0, 1200, 'hit at')
    check(index === 0 ? at === windup : at > previous, 'hit timing')
    previous = at
    return Object.freeze({ at, effects: list(hit.effects, 1, 8, 'effects', e => effect(e, auras)) })
  })
  const { combo } = item
  if (combo !== undefined) {
    record(combo, ['from', 'window'], 'combo')
  }
  return Object.freeze({
    ...identity(item),
    target: item.target,
    cost: integer(item.cost, 0, 1000000, 'cost'),
    cooldown: integer(item.cooldown, 0, 1200, 'cooldown'),
    recovery: integer(item.recovery, 0, 1200, 'recovery'),
    windup,
    hits,
    ...(combo && { combo: Object.freeze({ from: id(combo.from), window: integer(combo.window, 1, 1200, 'combo window') }) }),
  })
}

function indexById<T extends { id: string }>(items: readonly T[], field: string) {
  const index = new Map(items.map(item => [item.id, item]))
  check(index.size === items.length, `duplicate ${field} id`)
  return index
}

function fighter(item: CombatFighter, abilities: ReadonlyMap<string, CombatSkill>, gear: ReadonlyMap<string, CombatGear>): CombatFighter {
  record(item, ['id', 'name', 'team', 'stats', 'skills', 'equipment'], 'fighter')
  const skills = list(item.skills, 1, 12, 'fighter skills', id)
  check(new Set(skills).size === skills.length, 'duplicate fighter skill')
  for (const key of skills) {
    const ability = abilities.get(key)
    check(!!ability, 'skill reference')
    check(!ability.combo || skills.includes(ability.combo.from), 'combo prerequisite')
  }
  const slots = new Set<string>()
  const equipment = list(item.equipment, 0, 8, 'equipment', (key) => {
    const piece = gear.get(id(key))
    check(!!piece, 'gear reference')
    check(!slots.has(piece.slot), 'duplicate gear slot')
    slots.add(piece.slot)
    return key
  })
  return Object.freeze({ ...identity(item), team: id(item.team), stats: stats(item.stats, false), skills, equipment })
}

/** 读取并冻结版本化战斗素材；仅复用本入口已校验的不可变结果。 */
export function readCombatProject(input: unknown): CombatProject {
  if (typeof input === 'string' && input.length > limit) {
    throw new RangeError('Combat data too large')
  }
  const source: CombatProject = typeof input === 'string' ? JSON.parse(input) : input as CombatProject
  if (valid.has(source)) {
    return source
  }
  record(source, ['kind', 'version', 'seed', 'fighters', 'skills', 'auras', 'gear'], 'project')
  check(source.kind === 'wevu-combat' && source.version === 1, 'project version')
  const seed = integer(source.seed, 0, 0xFFFFFFFF, 'seed')
  const auras = list(source.auras, 0, 96, 'auras', aura)
  const auraIndex = indexById(auras, 'aura')
  const skills = list(source.skills, 1, 96, 'skills', item => skill(item, auraIndex))
  const abilities = indexById(skills, 'skill')
  const resolved = new Set<string>()
  for (let current of skills) {
    const path = new Set<string>()
    while (current.combo && !resolved.has(current.id)) {
      check(!path.has(current.id), 'cyclic combo chain')
      path.add(current.id)
      const parent = abilities.get(current.combo.from)
      check(!!parent, 'combo reference')
      current = parent
    }
    for (const key of path) {
      resolved.add(key)
    }
  }
  const gear = list(source.gear, 0, 96, 'gear', (item) => {
    record(item, ['id', 'name', 'slot', 'stats'], 'gear')
    return Object.freeze({ ...identity(item), slot: id(item.slot), stats: stats(item.stats, true) })
  })
  const pieces = indexById(gear, 'gear')
  const fighters = list(source.fighters, 2, 32, 'fighters', item => fighter(item, abilities, pieces))
  indexById(fighters, 'fighter')
  check(new Set(fighters.map(item => item.team)).size >= 2, 'teams')
  const project = Object.freeze({ kind: 'wevu-combat', version: 1, seed, fighters, skills, auras, gear } as const)
  if (JSON.stringify(project).length > limit) {
    throw new RangeError('Combat data too large')
  }
  valid.add(project)
  return project
}
