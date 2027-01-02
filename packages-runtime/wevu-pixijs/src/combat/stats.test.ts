import type { CombatAura, CombatGear, CombatStats } from './types'
import { describe, expect, it, vi } from 'vitest'
import { calculateDamage, createCombatVitals } from './stats'

const base: CombatStats = { maxHp: 100, maxMp: 30, attack: 11, defense: 100, crit: 25, critPower: 150, regen: 3 }
const coat: CombatGear = { id: 'coat', name: 'Coat', slot: 'body', stats: { maxHp: 20, maxMp: 5 } }
const ward: CombatAura = { id: 'ward', name: 'Ward', duration: 2, maxStacks: 2, stats: {}, shield: 10 }

describe('Combat damage', () => {
  it('mitigates flat damage too and floors only after applying a strict critical threshold', () => {
    expect(calculateDamage(base, base, 50, 4, 0.249)).toEqual({ amount: 7, critical: true })
    expect(calculateDamage(base, base, 50, 4, 0.25)).toEqual({ amount: 4, critical: false })
    const armored = { ...base, defense: 100_000 }
    expect(calculateDamage({ ...base, crit: 0 }, armored, 1, 0, 0)).toEqual({ amount: 1, critical: false })
    expect(calculateDamage(base, armored, 0, 0, 0).amount).toBe(0)
    const strong = { ...base, attack: 100_000, crit: 100, critPower: 500 }
    expect(calculateDamage(strong, { ...base, defense: 0 }, 5000, 1_000_000, 0.999)).toEqual({ amount: 30_000_000, critical: true })
  })
})

describe('Combat vitals', () => {
  it('starts full, swaps atomically, and cannot recover resources by cycling equipment', () => {
    const actor = createCombatVitals(base, [coat])
    const before = actor.equipment
    expect([actor.hp, actor.mp]).toEqual([120, 35])
    expect(actor.equip(coat)).toBe(false)
    expect(actor.equip({ ...coat, id: 'cape', stats: { maxHp: 30, maxMp: 15 } })).toBe(true)
    expect([actor.hp, actor.mp]).toEqual([120, 35])
    expect(actor.unequip('body')).toBe(true)
    expect(actor.unequip('body')).toBe(false)
    expect(before).toEqual([coat])
    expect(actor.equip(coat)).toBe(true)
    expect([actor.hp, actor.mp]).toEqual([100, 30])
    expect(actor.spend(31)).toBe(false)
    expect(actor.spend(30)).toBe(true)
    const emit = vi.fn()
    for (let step = 1; step < 20; step++) {
      actor.step(emit)
    }
    expect(actor.mp).toBe(0)
    actor.step(emit)
    expect(actor.mp).toBe(3)
  })

  it('rejects a ninth slot but allows replacement and restores clamped modifiers exactly', () => {
    const items = Array.from({ length: 8 }, (_, n) => ({ ...coat, id: `item${n}`, slot: `slot${n}`, stats: { attack: 20_000 } }))
    const actor = createCombatVitals(base, items)
    expect(actor.equip(coat)).toBe(false)
    expect(actor.stats.attack).toBe(100_000)
    const penalty = { attack: -100_000, maxHp: -500, maxMp: -30, defense: -150, crit: 90, critPower: -60, regen: -4 }
    expect(actor.equip({ ...coat, slot: 'slot1', stats: penalty })).toBe(true)
    expect(actor.stats).toEqual({ attack: 40_011, maxHp: 1, maxMp: 0, defense: 0, crit: 100, critPower: 100, regen: 0 })
    expect(actor.unequip('slot1')).toBe(true)
    expect(actor.stats).toEqual({ ...base, attack: 100_000 })
    expect([actor.hp, actor.mp]).toEqual([1, 0])
  })

  it('refreshes duration and attribution without shifting the pulse phase, including the last tick', () => {
    const poison: CombatAura = {
      id: 'poison',
      name: 'Poison',
      duration: 3,
      maxStacks: 2,
      stats: { attack: -3 },
      stun: true,
      pulse: { every: 2, kind: 'damage', amount: 7 },
    }
    const actor = createCombatVitals(base, [])
    const emit = vi.fn()
    actor.apply(poison, 'first')
    actor.step(emit)
    actor.apply(poison, 'second')
    actor.apply(poison, 'third')
    expect(actor.stats.attack).toBe(5)
    actor.step(emit)
    expect(actor.hp).toBe(86)
    actor.step(emit)
    expect(actor.stunned).toBe(true)
    expect(actor.auras).toMatchObject([{ source: 'third', remaining: 1, stacks: 2 }])
    actor.step(emit)
    expect(emit.mock.calls).toEqual([
      ['poison', 'third', 'damage', 14, 0],
      ['poison', 'third', 'damage', 14, 0],
      ['poison', 'third', 'expire', 0, 0],
    ])
    expect(actor.hp).toBe(72)
    expect(actor.auras).toEqual([])
    expect(actor.stunned).toBe(false)
    expect(actor.stats).toEqual(base)
  })

  it('uses oldest shields first and grants shield only on a new stack, never on refresh', () => {
    const actor = createCombatVitals(base, [])
    const other = createCombatVitals(base, [])
    actor.apply(ward, 'one')
    other.apply(ward, 'two')
    actor.apply({ ...ward, id: 'barrier', shield: 7 }, 'one')
    const before = actor.auras
    expect(actor.damage(12)).toEqual({ applied: 0, absorbed: 12 })
    expect(actor.auras.map(a => a.shield)).toEqual([0, 5])
    actor.apply(ward, 'one')
    actor.apply(ward, 'two')
    expect(actor.shield).toBe(15)
    expect(actor.damage(11)).toEqual({ applied: 0, absorbed: 11 })
    actor.apply(ward, 'one')
    expect(actor.auras.map(a => a.shield)).toEqual([0, 4])
    expect(actor.damage(9)).toEqual({ applied: 5, absorbed: 4 })
    expect(other.shield).toBe(10)
    expect(before.map(a => a.shield)).toEqual([10, 7])
  })

  it('resolves simultaneous pulses against still-active shields, reports effective healing and expires the remainder', () => {
    const actor = createCombatVitals(base, [])
    const emit = vi.fn()
    actor.damage(3)
    actor.apply({ ...ward, duration: 1 }, 'guard')
    actor.apply({ id: 'burn', name: 'Burn', duration: 1, maxStacks: 1, stats: {}, pulse: { every: 1, kind: 'damage', amount: 6 } }, 'foe')
    actor.apply({ id: 'cure', name: 'Cure', duration: 1, maxStacks: 1, stats: {}, pulse: { every: 1, kind: 'heal', amount: 5 } }, 'ally')
    actor.step(emit)
    expect(emit.mock.calls.slice(0, 2)).toEqual([['burn', 'foe', 'damage', 0, 6], ['cure', 'ally', 'heal', 3, 0]])
    expect(actor.shield).toBe(0)
    expect(actor.hp).toBe(100)
  })

  it('stops on lethal overkill before later pulses, expiration or resurrection', () => {
    const actor = createCombatVitals(base, [])
    const emit = vi.fn()
    const burn: CombatAura = { id: 'burn', name: 'Burn', duration: 1, stats: {}, maxStacks: 1, pulse: { every: 1, kind: 'damage', amount: 150 } }
    actor.apply(burn, 'foe')
    actor.apply({ ...burn, id: 'cure', pulse: { every: 1, kind: 'heal', amount: 50 } }, 'ally')
    actor.step(emit)
    actor.step(emit)
    expect(emit.mock.calls).toEqual([['burn', 'foe', 'damage', 100, 0]])
    expect(actor.heal(30)).toBe(0)
    actor.equip(coat)
    expect(actor.hp).toBe(0)
  })
})
