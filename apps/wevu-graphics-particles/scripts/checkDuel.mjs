import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createTrial } from '../benchmark/duel/match.ts'

const source = readFileSync(new URL('../benchmark/duel/ember.json', import.meta.url), 'utf8')

test('焰潮：看到读条后打断，守卫不会继续释放重锤', () => {
  const trial = createTrial(source)
  trial.tick()
  assert.equal(trial.battle.unit('boss').casting, 'slam')
  assert.equal(trial.cast(3), '')
  assert.equal(trial.battle.unit('boss').stunned, true)
  assert.equal(trial.battle.unit('boss').casting, undefined)
  trial.advance(1900)
  assert.equal(
    trial.battle.events.some(e => e.kind === 'damage' && e.cause === 'slam'),
    false,
  )
  assert.equal(trial.battle.events.filter(e => e.kind === 'interrupt').length, 1)
})
test('护盾被重锤吸收后记录真实伤害，木桩模式不反击', () => {
  const trial = createTrial(source)
  trial.tick()
  trial.cast(4)
  trial.advance(1850)
  const hit = trial.battle.events.find(e => e.kind === 'damage' && e.cause === 'slam')
  assert.equal(hit.absorbed, 54)
  assert.equal(hit.amount, 8)
  trial.reset(true)
  trial.advance(5000)
  assert.equal(trial.battle.unit('hero').hp, 255)
  assert.equal(trial.battle.unit('hero').shield, 0)
})
test('修改倍率、增加命中并导出，实战只在重开后使用草稿；穿脱装备不刷血', () => {
  const t = createTrial(source)
  t.reset(true)
  t.edit('adjust', 1)
  t.edit('add', 0)
  t.cast(0)
  t.advance(500)
  assert.equal(t.battle.unit('boss').hp, 437)
  const edited = createTrial(t.editor.exportProject())
  edited.reset(true)
  edited.cast(0)
  edited.advance(500)
  assert.equal(edited.battle.unit('boss').hp, 376)
  assert.deepEqual(
    edited.battle.events.filter(e => e.kind === 'damage').map(e => [e.amount, e.critical]),
    [
      [35, false],
      [59, true],
    ],
  )
  assert.equal(edited.battle.events.filter(e => e.kind === 'damage').length, 2)
  assert.equal(edited.equip(2), false)
  edited.advance(500)
  assert.ok(edited.equip(2))
  assert.equal(edited.battle.unit('hero').stats.maxHp, 290)
  assert.equal(edited.battle.unit('hero').hp, 255)
  assert.ok(edited.equip(2))
  assert.equal(edited.battle.unit('hero').stats.maxHp, 255)
})
test('连续施放三段连招触发破甲与灼烧，实战胜负均能到达', () => {
  const game = createTrial(source)
  for (let n = 0; n < 30 && !game.battle.winner; n++) {
    const { skills } = game.snapshot()
    const index = [2, 1, 0, 3, 4, 5].find(i => skills[i].available)
    if (index !== undefined) {
      game.cast(index)
    }
    game.advance(250)
  }
  assert.equal(game.battle.winner, 'tide')
  assert.ok(game.battle.events.some(e => e.kind === 'aura' && e.cause === 'crack'))
  assert.ok(game.battle.events.some(e => e.kind === 'damage' && e.cause === 'burn'))
  game.reset(false)
  game.advance(30000)
  assert.equal(game.battle.winner, 'magma')
})

test('同一命中中的潮盾、回春独立展示，调整回春不会延长护盾', () => {
  const t = createTrial(source)
  t.edit('select', 4)
  assert.deepEqual(t.inspect().effects.map(p => p.label), ['潮盾 2.50s', '回春 2.50s'])
  t.edit('effect', 1)
  t.edit('property', 8)
  t.edit('adjust', 1)
  assert.deepEqual(t.inspect().effects.map(p => p.label), ['潮盾 2.50s', '回春 2.55s'])
  t.reset(true)
  t.cast(4)
  t.advance(2500)
  assert.equal(t.battle.unit('hero').shield, 0)
  assert.deepEqual(t.battle.unit('hero').auras.map(a => a.id), ['mend'])
})

test('基础技能可调到有能量支撑的费用，不能把所有基础技能改为无法负担', () => {
  const t = createTrial(source)
  t.edit('property', 2)
  t.edit('adjust', 1)
  t.reset(true)
  assert.equal(t.cast(0), '')
  assert.equal(t.battle.unit('hero').mp, 79)
  const data = JSON.parse(source)
  for (const skill of data.skills) {
    if (data.fighters[0].skills.includes(skill.id)) {
      skill.cost = 81
    }
  }
  assert.throws(() => t.editor.importProject(data), /能量可持续/)
  assert.equal(t.editor.project.skills[0].cost, 1)
})
