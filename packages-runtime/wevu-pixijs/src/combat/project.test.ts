import { describe, expect, it } from 'vitest'
import { readCombatProject } from './project'

function resource() {
  const stats = { maxHp: 1, maxMp: 0, attack: 10, defense: 0, crit: 100, critPower: 500, regen: 0 }
  const skill = {
    id: 'strike',
    name: ' 攻击 ',
    target: 'enemy',
    cost: 0,
    cooldown: 0,
    recovery: 1,
    windup: 1,
    hits: [{ at: 1, effects: [{ kind: 'aura', id: 'burn' }] }],
  }
  return {
    kind: 'wevu-combat',
    version: 1,
    seed: 0xFFFFFFFF,
    fighters: [
      { id: 'one', name: '甲', team: 'blue', stats, skills: ['finish', 'strike'], equipment: ['axe'] },
      { id: 'two', name: '乙', team: 'red', stats, skills: ['strike'], equipment: [] },
    ],
    skills: [
      { ...skill, id: 'finish', combo: { from: 'strike', window: 1 } },
      skill,
    ],
    gear: [{ id: 'axe', name: '斧', slot: 'hand', stats: { defense: -1 } }],
    auras: [{ id: 'burn', name: '灼烧', duration: 2, maxStacks: 1, stats: {}, pulse: { kind: 'damage', every: 2, amount: 5 } }],
  }
}

describe('readCombatProject', () => {
  it('isolates nested resources, normalizes names and reuses only validated snapshots', () => {
    const source = resource()
    const project = readCombatProject(source)
    expect(readCombatProject(JSON.stringify(source))).toEqual(project)
    expect(readCombatProject(project)).toBe(project)
    source.auras[0]!.pulse.amount = 0
    source.fighters[0]!.skills.pop()
    expect(project.auras[0]!.pulse!.amount).toBe(5)
    expect(project.fighters[0]!.skills).toEqual(['finish', 'strike'])
    expect(project.skills[0]!.name).toBe('攻击')
    expect(Reflect.set(project.skills[0]!.hits[0]!.effects[0]!, 'id', 'other')).toBe(false)
    expect(Reflect.set(project.gear[0]!.stats, 'defense', 99)).toBe(false)
    expect(() => readCombatProject(source)).toThrow(/pulse amount/)
  })

  it('rejects cycles even in unused skills and rejects incomplete loadouts', () => {
    const source = resource()
    const strike = source.skills[1]!
    source.fighters[0]!.skills = ['finish']
    expect(() => readCombatProject(source)).toThrow(/prerequisite/)
    source.fighters[0]!.skills = ['strike']
    Object.assign(source.skills[0]!, { combo: { from: 'missing', window: 2 } })
    expect(() => readCombatProject(source)).toThrow(/combo reference/)
    source.skills.push({ ...strike, id: 'other', combo: { from: 'finish', window: 1 } })
    Object.assign(source.skills[0]!, { combo: { from: 'other', window: 2 } })
    expect(() => readCombatProject(source)).toThrow(/cyclic/)
  })

  it('enforces distinct slots and referential integrity within each category', () => {
    const source = resource()
    source.fighters[0]!.equipment.push('bow')
    expect(() => readCombatProject(source)).toThrow(/gear reference/)
    source.gear.push({ ...source.gear[0]!, id: 'bow' })
    expect(() => readCombatProject(source)).toThrow(/slot/)
    source.gear[1]!.slot = 'back'
    source.auras[0]!.id = 'axe'
    expect(() => readCombatProject(source)).toThrow(/aura reference/)
  })

  it('requires ordered hits and a nonempty, closed effect vocabulary', () => {
    const source = resource()
    const hits = source.skills[0]!.hits
    const first = hits[0]!
    first.at = 0
    expect(() => readCombatProject(source)).toThrow(/timing/)
    first.at = 1
    hits.push({ ...first })
    expect(() => readCombatProject(source)).toThrow(/timing/)
    hits[1]!.at = 2
    hits[1]!.effects = []
    expect(() => readCombatProject(source)).toThrow(/effects/)
    hits[1]!.effects.push({ kind: 'script', id: 'burn' })
    expect(() => readCombatProject(source)).toThrow(/effect kind/)
  })

  it('rejects accessors without evaluating them, invalid stats and reserved IDs', () => {
    const source = resource()
    source.fighters[0]!.team = 'constructor'
    expect(() => readCombatProject(source)).toThrow(/id/)
    source.fighters[0]!.team = 'blue'
    source.fighters[0]!.stats.regen = 0.5
    expect(() => readCombatProject(source)).toThrow(/regen/)
    Object.defineProperty(source, 'fighters', {
      get() {
        throw new Error('executed')
      },
    })
    expect(() => readCombatProject(source)).toThrow(/Invalid combat project/)
  })

  it('bounds both raw JSON and expanded shared object graphs', () => {
    const source = resource()
    const json = JSON.stringify(source)
    expect(readCombatProject(json.padEnd(262144)).seed).toBe(0xFFFFFFFF)
    expect(() => readCombatProject(json.padEnd(262145))).toThrow(/too large/)
    const strike = source.skills[1]!
    const effects = Array.from({ length: 8 }, () => strike.hits[0]!.effects[0]!)
    const hits = Array.from({ length: 12 }, (_, i) => ({ at: i + 1, effects }))
    for (let i = 0; i < 94; i++) {
      source.skills.push({ ...strike, id: `strike${i}`, hits })
    }
    expect(() => readCombatProject(source)).toThrow(/too large/)
  })
})
