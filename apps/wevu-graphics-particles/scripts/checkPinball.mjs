import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPinball } from '../benchmark/scope/pinball.ts'

test('场景树与画布共用命中；调整导轨后，旋转框命中与撤销同步', () => {
  let frame
  const game = createPinball((board) => {
    frame = board
  })
  assert.equal(game.highlight(74, 88), 'ring0')
  assert.equal(game.report().title, '珊瑚环')
  assert.equal(game.highlight(103, 144), 'west')
  game.inspector.set('angle', Math.PI / 2)
  game.draw()
  assert.equal(frame.selected, 'west')
  assert.equal(game.highlight(103, 119), 'west')
  game.inspector.undo()
  assert.equal(game.highlight(103, 119), undefined)
  game.inspector.select('orb')
  game.inspector.set('x', 200)
  game.draw()
  assert.equal(frame.pins[0].body.x, 200)
  assert.equal(game.inspector.undo(), true)
  assert.equal(frame.pins[0].body.x, 180)
  assert.equal(game.inspector.redo(), true)
  assert.equal(frame.pins[0].body.x, 200)
  game.dispose()
})
test('接触断点在碰撞步停止补帧，手动单步不污染采样；直射和侧射点亮三环', () => {
  let frame
  const game = createPinball((board) => {
    frame = board
  })
  game.arm()
  for (const [i, direction] of [0, -1, 1].entries()) {
    game.launch(direction)
    for (let f = 0; f < 30 && game.clock.running; f++) {
      game.clock.frame(50)
    }
    assert.equal(game.report().running, false)
    assert.equal(game.report().score, (i + 1) * 100)
    assert.equal(game.report().contacts, 1)
    assert.match(game.report().stopped, /环/)
    assert.equal(frame.contacts.length, 1)
    if (i === 0) {
      const count = game.clock.stats().count
      const step = game.clock.tick
      game.clock.step()
      assert.equal(game.clock.tick, step + 1)
      assert.equal(game.clock.stats().count, count)
      assert.equal(game.report().contacts, 0)
    }
  }
  assert.equal(game.clock.stats().slow, game.clock.stats().count)
  const log = JSON.parse(game.clock.exportTrace())
  assert.ok(log.frames.at(-1).values.tick > 0)
  game.launch(0)
  assert.equal(game.report().score, 0)
  game.dispose()
})
test('两档星尘使用真实缓存；切换命中，回收不破坏在用点阵', () => {
  let current
  const g = createPinball((board) => {
    current = board
  })
  g.draw()
  const initial = current.dots
  g.switchStars()
  assert.equal(current.dots.length, 768 * 3)
  g.switchStars()
  assert.equal(current.dots, initial)
  assert.equal(g.resource().hits, 1)
  assert.equal(g.collect(), 768 * 6)
  assert.equal(g.resource().bytes, initial.byteLength)
  g.draw()
  assert.equal(current.dots, initial)
  g.dispose()
})

test('反射速度越过可编辑范围仍能查看和修正，并可撤销恢复原读数', () => {
  let board
  const g = createPinball((frame) => {
    board = frame
  })
  for (const [key, v] of Object.entries({ x: 103, y: 160, vx: 480, vy: -480 })) {
    g.inspector.set(key, v)
  }
  g.clock.step()
  const reflected = board.pins[0].body.vy
  assert.ok(Math.abs(reflected) > 480)
  assert.equal(g.inspector.fields().find(v => v.key === 'vy').value, reflected)
  assert.throws(() => g.inspector.set('vy', 485), RangeError)
  g.inspector.set('vy', 120)
  assert.equal(board.pins[0].body.vy, 120)
  g.inspector.undo()
  assert.equal(board.pins[0].body.vy, reflected)
  g.dispose()
})
