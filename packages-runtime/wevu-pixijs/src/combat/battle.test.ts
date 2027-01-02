import { expect, it } from 'vitest'
import { createBattle } from './battle'
import { createCombatEditor } from './editor'

const stats = { maxHp: 200, maxMp: 30, attack: 20, defense: 0, crit: 0, critPower: 150, regen: 2 }
const damage = { kind: 'damage', power: 100, flat: 0 }
const strike = {
  id: 'cut',
  name: 'cut',
  target: 'enemy',
  cost: 4,
  cooldown: 18,
  windup: 2,
  recovery: 8,
  hits: [
    { at: 2, effects: [damage] },
    { at: 5, effects: [damage] },
  ],
}
const burst = {
  ...strike,
  id: 'burst',
  windup: 0,
  cost: 8,
  hits: [{ at: 0, effects: [damage, { kind: 'aura', id: 'burn' }] }],
  combo: { from: 'cut', window: 4 },
}
const interrupt = {
  ...strike,
  id: 'interrupt',
  windup: 0,
  hits: [{ at: 0, effects: [{ kind: 'interrupt' }, { kind: 'aura', id: 'stun' }] }],
}
const crowd = { ...strike, id: 'crowd', target: 'enemies', windup: 0, hits: [{ at: 0, effects: [damage] }] }
const heal = { ...crowd, id: 'heal', target: 'ally', hits: [{ at: 0, effects: [{ kind: 'heal', flat: 17, power: 0 }] }] }
const skills = [strike, burst, interrupt, crowd, heal]
const raw = {
  kind: 'wevu-combat',
  version: 1,
  seed: 10,
  skills,
  gear: [{ id: 'axe', name: '斧', slot: 'hand', stats: { attack: 12 } }],
  auras: [
    { id: 'stun', name: 'stun', duration: 2, maxStacks: 1, stun: true, stats: {} },
    { id: 'burn', name: 'burn', duration: 4, maxStacks: 2, stats: {}, pulse: { kind: 'damage', every: 2, amount: 3 } },
  ],
  fighters: ['a', 'b', 'c'].map(id => ({
    id,
    name: id,
    team: id === 'a' ? 'north' : 'south',
    skills: skills.map(s => s.id),
    stats,
    equipment: [],
  })),
}
it('验证目标后才扣费，前招末击前不能连招，窗口可取消后摇', () => {
  const b = createBattle(raw)
  expect(b.check('a', 'cut', 'a')).toBe('target')
  expect(b.check('a', 'burst', 'b')).toBe('combo')
  expect(b.cast('a', 'cut', 'a')).toBe(false)
  expect(b.unit('a').mp).toBe(30)
  expect(b.cast('a', 'cut', 'b')).toBe(true)
  b.advance(99)
  expect(b.unit('b').hp).toBe(200)
  b.advance(1)
  expect(b.unit('b').hp).toBe(180)
  expect(b.comboRemaining('a', 'burst')).toBe(0)
  expect(b.equip('a', 'axe')).toBe(false)
  b.advance(150)
  expect(b.unit('a').recovery).toBe(8)
  expect(b.comboRemaining('a', 'burst')).toBe(4)
  expect(b.cast('a', 'burst', 'b')).toBe(true)
  expect(b.unit('a').mp).toBe(18)
  expect(b.unit('b').hp).toBe(140)
  b.advance(200)
  expect(b.unit('b').hp).toBe(134)
  expect(b.unit('b').auras).toEqual([])
})
it('窗口结束帧拒绝，并保持能量与剩余冷却', () => {
  const b = createBattle(raw)
  b.cast('a', 'cut', 'b')
  b.advance(400)
  expect(b.comboRemaining('a', 'burst')).toBe(1)
  b.step()
  expect(b.cast('a', 'burst', 'b')).toBe(false)
  expect(b.unit('a').mp).toBe(26)
  b.advance(200)
  expect(b.check('a', 'cut', 'b')).toBe('cooldown')
  expect(b.equip('a', 'axe')).toBe(true)
  expect(b.unit('a').stats.attack).toBe(32)
  expect(b.cooldown('a', 'cut')).toBe(5)
})
it('打断多段施法不会退费或补发后续命中，眩晕精确到期', () => {
  const b = createBattle(raw)
  b.cast('a', 'cut', 'b')
  b.advance(100)
  b.cast('b', 'interrupt', 'a')
  expect(b.unit('a').casting).toBeUndefined()
  expect(b.check('a', 'crowd')).toBe('stunned')
  b.advance(100)
  expect(b.unit('a').stunned).toBe(false)
  b.advance(100)
  expect(b.unit('b').hp).toBe(180)
  expect(b.unit('a').mp).toBe(26)
  expect(b.comboRemaining('a', 'burst')).toBe(0)
  expect(b.events.filter(e => e.kind === 'interrupt')).toHaveLength(1)
})
it('范围伤害只选择敌方，治疗不能针对敌人', () => {
  const b = createBattle(raw)
  b.cast('a', 'crowd')
  expect(['a', 'b', 'c'].map(id => b.unit(id).hp)).toEqual([200, 180, 180])
  expect(b.cast('b', 'heal', 'a')).toBe(false)
  expect(b.cast('b', 'heal', 'c')).toBe(true)
  expect(b.unit('c').hp).toBe(197)
})
it('相同随机种子在不同帧切分与重置后重现同一结果，终局冻结', () => {
  const b = createBattle({ ...raw, fighters: raw.fighters.map(f => ({ ...f, stats: { ...stats, crit: 50, maxHp: 18 } })) })
  b.cast('a', 'crowd')
  const first = b.events
  expect(b.winner).toBe('north')
  expect(b.check('b', 'heal', 'c')).toBe('finished')
  b.advance(5000)
  expect(b.tick).toBe(0)
  b.reset()
  b.cast('a', 'crowd')
  expect(b.events).toEqual(first)
})
it('改动命中列会校验完整时序，失败不覆盖重做记录或旧战斗', () => {
  const e = createCombatEditor(raw)
  const b = createBattle(e.project)
  e.retime('cut', 4)
  const json = e.exportProject()
  e.undo()
  expect(() => e.hit('cut', 1, 2, [{ kind: 'interrupt' }])).toThrow()
  expect(() => e.change('cut', { combo: { from: 'burst', window: 3 } })).toThrow()
  e.redo()
  expect(e.exportProject()).toBe(json)
  expect(e.project.skills[0]?.hits.map(h => h.at)).toEqual([4, 7])
  expect(b.project.skills[0]?.windup).toBe(2)
})
