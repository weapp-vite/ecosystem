import { expect, it } from 'vitest'
import { progressionGear, progressionStats } from './combat'
import { createProgression } from './profile'

const raw = {
  kind: 'wevu-progression',
  version: 1,
  id: 'lake',
  seed: 3201,
  initial: { gold: 20, items: [] },
  levels: [
    { xp: 0, points: 0, bonus: {} },
    { xp: 10, points: 1, bonus: { attack: 3 } },
    { xp: 25, points: 3, bonus: { maxHp: 25 } },
  ],
  talents: [
    {
      id: 'first',
      name: 'A',
      level: 2,
      requires: [],
      ranks: [
        { cost: 1, bonus: { attack: 5 } },
        { cost: 1, bonus: { attack: 7 } },
      ],
    },
    { id: 'second', name: 'B', level: 3, requires: [{ id: 'first', rank: 2 }], ranks: [{ cost: 2, bonus: { defense: 8 } }] },
  ],
  items: [
    { id: 'a', name: 'A', capacity: 9, buy: 4, sell: 1, stock: 9 },
    { id: 'b', name: 'B', capacity: 16, sell: 1 },
  ],
  recipes: [
    { id: 'ore', name: 'Ore', level: 2, cost: { gold: 2, items: [{ item: 'a', count: 2 }] }, output: { item: 'b', count: 1 } },
  ],
  enhancements: [
    { gear: 'sword', name: 'Sword', ranks: [{ level: 2, cost: { gold: 3, items: [{ item: 'b', count: 1 }] }, bonus: { attack: 9 } }] },
  ],
  loot: [
    {
      id: 'fight',
      name: 'Fight',
      xp: 27,
      gold: 10,
      guaranteed: [{ item: 'a', count: 3 }],
      rolls: 1,
      pool: [
        { item: 'a', weight: 7, min: 1, max: 2 },
        { item: 'b', weight: 3, min: 1, max: 2 },
      ],
    },
  ],
}
const hero = { maxHp: 100, maxMp: 40, attack: 8, defense: 7, crit: 1, critPower: 150, regen: 2 }
it('一次跨级领取每个门槛的奖励；前置天赋、重置和满级无重复点数', () => {
  const p = createProgression(raw)
  expect(p.learn('first')).toEqual({ ok: false, reason: 'level' })
  expect(p.award('fight', 'one')).toEqual({ ok: true })
  expect([p.level, p.points, p.xp, p.nextXp]).toEqual([3, 4, 25, undefined])
  expect(p.canLearn('second')).toBe('requires')
  p.learn('first')
  expect(p.canLearn('second')).toBe('requires')
  p.learn('first')
  p.learn('second')
  expect(p.points).toBe(0)
  expect(progressionStats(p, hero)).toMatchObject({ attack: 23, defense: 15, maxHp: 125 })
  expect(p.refund().ok).toBe(true)
  expect(p.refund().ok).toBe(false)
  expect(progressionStats(p, hero)).toMatchObject({ attack: 11, defense: 7, maxHp: 125 })
  p.sell('a', 3)
  expect(p.award('fight', 'two').ok).toBe(true)
  expect(p.points).toBe(4)
})
it('背包溢出不会消耗领奖标识或随机序列；重试结果和新角色相同', () => {
  const p = createProgression({ ...raw, initial: { gold: 20, items: [{ item: 'a', count: 9 }] } })
  const old = p.save()
  expect(p.award('fight', 'one')).toEqual({ ok: false, reason: 'capacity' })
  expect(p.save()).toBe(old)
  expect(p.claimed('one')).toBe(false)
  p.sell('a', 9)
  p.award('fight', 'one')
  const fresh = createProgression(raw)
  fresh.award('fight', 'one')
  expect(p.lastReward).toEqual(fresh.lastReward)
  const before = p.save()
  expect(p.award('fight', 'one')).toEqual({ ok: false, reason: 'duplicate' })
  expect(p.save()).toBe(before)
})
it('带权掉落相同种子可重放，保证奖励和随机奖励合并后再检查总容量', () => {
  const rules = { ...raw, loot: [{ ...raw.loot[0], rolls: 3, pool: [{ item: 'a', weight: 1, min: 2, max: 2 }] }] }
  const p = createProgression(rules)
  p.buy('a')
  expect(p.award('fight', 'one')).toEqual({ ok: false, reason: 'capacity' })
  p.sell('a')
  expect(p.award('fight', 'one').ok).toBe(true)
  expect(p.lastReward?.items).toEqual([{ item: 'a', count: 9 }])
  expect(p.amount('a')).toBe(9)
})
it('合成和强化一次扣款，装备模板未改写；读档后不重复发奖，库存与下一次掉落一致', () => {
  const p = createProgression(raw)
  const sword = { id: 'sword', slot: 'hand', name: 'Sword', stats: { attack: 4 } }
  expect(p.craft('ore')).toEqual({ ok: false, reason: 'level' })
  expect(p.enhance('sword')).toEqual({ ok: false, reason: 'level' })
  p.award('fight', 'first')
  p.buy('a', 2)
  p.craft('ore')
  p.enhance('sword')
  p.learn('first')
  expect(p.gold).toBe(17)
  expect(p.gearRank('sword')).toBe(1)
  expect(p.enhance('sword')).toEqual({ ok: false, reason: 'maximum' })
  const q = createProgression(raw)
  q.restore(p.save())
  expect(q.save()).toBe(p.save())
  expect(q.stock('a')).toBe(7)
  expect(q.inventory).toEqual(p.inventory)
  expect(progressionGear(q, sword).stats.attack).toBe(13)
  expect(sword.stats.attack).toBe(4)
  expect(q.award('fight', 'first').ok).toBe(false)
  for (const actor of [p, q]) {
    actor.sell('a', 3)
    actor.award('fight', 'second')
  }
  expect(q.lastReward).toEqual(p.lastReward)
  expect(q.save()).toBe(p.save())
})
it('无效记录、重复领取和不兼容配置不污染当前账本', () => {
  const p = createProgression(raw)
  p.buy('a')
  const save = p.save()
  const slot = JSON.parse(save)
  for (const commands of [
    [['sell', 'b', 1]],
    [
      ['award', 'fight', 'one'],
      ['award', 'fight', 'one'],
    ],
    [['learn', 'second']],
    [['buy', 'a', 1.5]],
    [['__proto__']],
  ]) {
    expect(() => p.restore(JSON.stringify({ ...slot, history: commands }))).toThrow()
    expect(p.save()).toBe(save)
  }
  expect(() => p.restore(createProgression({ ...raw, seed: 1 }).save())).toThrow()
  expect(p.gold).toBe(16)
})

it('显示实际入账经验，满级后领奖不再显示虚增经验', () => {
  const p = createProgression(raw)
  expect(p.award('fight', 'one').ok).toBe(true)
  expect(p.lastReward?.xp).toBe(25)
  p.sell('a', 3)
  expect(p.award('fight', 'two').ok).toBe(true)
  expect(p.lastReward?.xp).toBe(0)
  expect(p.xp).toBe(25)
})
