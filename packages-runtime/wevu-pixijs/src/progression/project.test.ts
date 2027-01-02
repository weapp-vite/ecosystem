import { describe, expect, it } from 'vitest'
import { readProgressionProject } from './project'

function resource() {
  const stack = { item: 'ore', count: 2 }
  const cost = { gold: 0, items: [stack] }
  const bonus = { attack: -10000 }
  const talent = { id: 'base', name: '基础', level: 1, requires: [] as { id: string, rank: number }[], ranks: [{ cost: 1, bonus }] }
  return {
    kind: 'wevu-progression',
    version: 1,
    id: 'quest',
    seed: 0xFFFFFFFF,
    initial: cost,
    levels: [{ xp: 0, points: 1, bonus }, { xp: 10, points: 2, bonus: {} }],
    talents: [{ ...talent, id: 'extra', requires: [{ id: 'base', rank: 1 }] }, talent],
    items: [{ id: 'ore', name: ' 矿石 ', capacity: 2, buy: 4, sell: 3, stock: 0 }, { id: 'gem', name: '宝石', capacity: 1 }],
    recipes: [{ id: 'cut', name: '切割', level: 2, cost, output: { item: 'gem', count: 1 } }],
    enhancements: [{ gear: 'axe', name: '斧', ranks: [{ level: 1, cost: { gold: 1, items: [] }, bonus }] }],
    loot: [{ id: 'mine', name: '矿洞', xp: 1, gold: 0, guaranteed: [stack], rolls: 1, pool: [{ item: 'ore', min: 1, max: 2, weight: 1 }] }],
  }
}

describe('readProgressionProject', () => {
  it('isolates overlapping loot and nested bonuses, preserving zero stock and forward requirements', () => {
    const source = resource()
    const project = readProgressionProject(source)
    expect(readProgressionProject(JSON.stringify(source))).toEqual(project)
    expect(readProgressionProject(project)).toBe(project)
    source.initial.items[0]!.count = 1
    source.talents[0]!.ranks[0]!.bonus.attack = 0
    expect(project.items[0]).toMatchObject({ name: '矿石', stock: 0 })
    expect(project.loot[0]!.guaranteed[0]!.count).toBe(2)
    expect(project.enhancements[0]!.ranks[0]!.bonus.attack).toBe(-10000)
    expect(Object.isFrozen(project.talents[0]!.requires)).toBe(true)
    expect(Object.isFrozen(project.recipes[0]!.cost.items[0])).toBe(true)
    expect(Object.isFrozen(project.loot[0]!.pool[0])).toBe(true)
    expect(() => readProgressionProject(JSON.stringify(source).padEnd(262144))).toThrow(RangeError)
  })

  it('rejects accessor fields and array elements without running them', () => {
    let accessed = false
    const get = () => {
      accessed = true
      return 1
    }
    const source = resource()
    Object.defineProperty(source.items[0], 'buy', { get })
    expect(() => readProgressionProject(source)).toThrow(TypeError)
    const next = resource()
    Object.defineProperty(next.levels, 0, { get })
    expect(() => readProgressionProject(next)).toThrow(TypeError)
    expect(accessed).toBe(false)
  })

  it('rejects cycles, missing prerequisites and unavailable ranks', () => {
    const source = resource()
    source.talents[1]!.requires.push({ id: 'extra', rank: 1 })
    expect(() => readProgressionProject(source)).toThrow(/cyclic/)
    source.talents[1]!.requires = [{ id: 'missing', rank: 1 }]
    expect(() => readProgressionProject(source)).toThrow(/requirement/)
    source.talents[1]!.requires = []
    source.talents[0]!.requires[0]!.rank = 2
    expect(() => readProgressionProject(source)).toThrow(/requirement/)
  })

  it('rejects invalid data even in frozen inputs', () => {
    const source = resource()
    const item = source.items[0]!
    const recipe = source.recipes[0]!
    const table = source.loot[0]!
    const level = source.levels[0]!
    for (const patch of [
      { id: 'constructor' },
      { seed: Number.NaN },
      { levels: [level, level] },
      { levels: [{ ...level, bonus: { speed: 1 } }] },
      { levels: [{ ...level, bonus: { attack: 10001 } }] },
      { talents: Object.assign([], { execute: () => 1 }) },
      { initial: { gold: 0, items: [...source.initial.items, ...source.initial.items] } },
      { initial: { gold: 0, items: [{ item: 'gem', count: 2 }] } },
      { items: [{ ...item, sell: 5 }, source.items[1]] },
      { items: [item, { ...source.items[1], stock: 1 }] },
      { recipes: [{ ...recipe, cost: { gold: 0, items: [] } }] },
      { recipes: [{ ...recipe, output: { item: 'unknown', count: 1 } }] },
      { recipes: [{ ...recipe, level: 3 }] },
      { enhancements: [...source.enhancements, ...source.enhancements] },
      { loot: [{ ...table, pool: [] }] },
      { loot: [{ ...table, pool: [{ ...table.pool[0], min: 3 }] }] },
      { loot: [{ ...table, pool: [{ ...table.pool[0], weight: 0.5 }] }] },
    ]) {
      expect(() => readProgressionProject(Object.freeze({ ...source, ...patch })), JSON.stringify(patch)).toThrow()
    }
  })
})
