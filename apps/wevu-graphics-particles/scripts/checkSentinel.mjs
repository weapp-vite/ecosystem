import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createBrainEditor, readBrainProject } from '@wevu/pixijs/ai'
import { createMission, exit, validateWatch } from '../benchmark/signal/scenario.ts'

const source = readBrainProject(readFileSync(new URL('../benchmark/signal/watch.json', import.meta.url), 'utf8'))

test('同一局守卫从巡逻切换到追踪，受伤优先于命令，取消后恢复', () => {
  const m = createMission(source)
  m.tick()
  assert.equal(m.brains[0].state, 'watch')
  assert.ok(m.beacon(0))
  m.tick()
  assert.equal(m.agents[0].contact.id, 'beacon')
  assert.equal(m.brains[0].state, 'alarm')
  assert.equal(m.agents[0].doing, 'chase')
  assert.ok(m.rally('wedge'))
  m.tick()
  assert.ok(m.brains.every(b => b.state === 'squad'))
  m.weaken(1)
  m.tick()
  assert.equal(m.brains[1].state, 'rest')
  assert.ok(m.brains[1].interruptions > 0)
  assert.ok(m.rally())
  m.tick()
  assert.ok(m.brains.every(b => b.state !== 'squad'))
  m.dispose()
})
test('改写优先级经导出、导入、回滚后改变实际决策', () => {
  const e = createBrainEditor(source, validateWatch)
  e.moveEdge(1, 0)
  const edited = readBrainProject(e.exportScene())
  const m = createMission(edited)
  m.weaken(0)
  assert.ok(m.rally('line'))
  m.tick()
  assert.equal(m.brains[0].state, 'squad')
  e.undo()
  m.configure(e.project)
  m.tick()
  assert.equal(m.brains[0].state, 'rest')
  m.dispose()
})
test('三个阵型目标独立，走位和隐身通关不穿墙', () => {
  const m = createMission(source)
  m.hide()
  assert.equal(m.move({ x: 4, y: 5 }), false)
  for (const f of ['line', 'column', 'wedge']) {
    assert.ok(m.rally(f))
    assert.equal(new Set(m.agents.map(a => JSON.stringify(a.order))).size, 3)
    m.tick()
  }
  assert.ok(m.move(exit))
  for (let i = 0; i < 180 && !m.outcome; i++) {
    m.tick()
    assert.ok(m.mesh.contains(m.hero, 0.23))
    for (const a of m.agents) {
      assert.ok(m.mesh.contains(a.unit.position, 0.23))
      assert.equal(a.contact, undefined)
    }
  }
  assert.equal(m.outcome, 'arrived')
  m.dispose()
})

test('延迟撤退达到门槛后，低电状态不会因计时清零被次级集结令反复抢占', () => {
  const editor = createBrainEditor(source, validateWatch)
  editor.edge(0, { ...source.edges[0], after: 0.25 })
  const game = createMission(readBrainProject(editor.exportScene()))
  assert.ok(game.rally('line'))
  game.weaken(0)
  for (let i = 0; i < 5; i++) {
    game.tick()
    assert.equal(game.brains[0].state, 'squad')
  }
  for (let i = 0; i < 10; i++) {
    game.tick()
    assert.equal(game.brains[0].state, 'rest')
  }
  assert.ok(game.agents[0].battery > 25)
  for (let i = 0; i < 70; i++) {
    game.tick()
  }
  assert.equal(game.agents[0].battery, 100)
  assert.equal(game.brains[0].state, 'squad')
  game.dispose()
})
