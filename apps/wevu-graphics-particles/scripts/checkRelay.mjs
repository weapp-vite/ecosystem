import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createRelay } from '../src/engines/relay/game.ts'

const module = new WebAssembly.Module(readFileSync(new URL(import.meta.resolve('@wevu/pixijs/physics.wasm'))))
const dt = 1 / 120
const sources = {
  wasm: () => WebAssembly.instantiate(module),
  ts: () => Promise.reject(new Error('WASM unavailable')),
}

for (const [backend, load] of Object.entries(sources)) {
  test(`${backend}: aim stays in bounds; missed returns cost one life; restart clears state`, async () => {
    const g = await createRelay(load)
    assert.equal(g.backend, backend)
    const initial = g.bricks.length
    for (const [aim, expected] of [[-10, 50], [500, 290]]) {
      g.move(aim)
      assert.equal(g.paddleX, expected)
      assert.equal(g.ball.x, expected)
    }
    for (let lives = 2; lives >= 0; lives--) {
      g.move(170)
      g.launch()
      for (let frame = 0; frame < 1800 && g.phase === 'playing'; frame++) {
        g.move(g.ball.x < 170 ? 290 : 50)
        g.advance(dt)
      }
      assert.equal(g.lives, lives)
      assert.equal(g.phase, lives ? 'ready' : 'lost')
      assert.equal(g.combo, 0)
    }
    assert.ok(g.score > 0 && g.bricks.length < initial)
    g.reset()
    assert.equal(g.phase, 'ready')
    assert.equal(g.score, 0)
    assert.equal(g.lives, 3)
    assert.equal(g.bricks.length, initial)
    assert.equal(g.effects.length, 0)
    g.dispose()
    g.launch()
    assert.equal(g.bricks.length, 0)
    assert.equal(g.phase, 'ready')
  })

  test(`${backend}: three playable formations, two-hit armor, chain scoring and deflection`, async () => {
    const g = await createRelay(load)
    let score = 0
    let armored = false
    let streak = false
    let left = false
    let right = false
    for (let i = 0; i < 36000 && g.phase !== 'won'; i++) {
      if (g.phase === 'clear') {
        assert.equal(g.bricks.length, 0)
        const level = g.level
        g.launch()
        assert.equal(g.level, level + 1)
        assert.equal(g.phase, 'ready')
        assert.equal(g.score, score)
        continue
      }
      if (g.phase === 'ready') {
        g.launch()
        continue
      }
      assert.equal(g.phase, 'playing')
      const b = g.ball
      g.move(b.x + 22 * Math.sin(i * 0.016))
      const vy = b.vy
      g.advance(dt)
      if (vy > 0 && b.vy < 0 && b.y > 530) {
        assert.equal(g.combo, 0)
        left ||= b.vx < 0
        right ||= b.vx > 0
      }
      if (g.phase === 'playing') {
        assert.ok(b.x >= 16.999 && b.x <= 323.001 && b.y >= 90.999)
        assert.ok(Math.abs(Math.hypot(b.vx, b.vy) - (300 + 40 * g.level)) < 1e-6)
      }
      if (g.score !== score) {
        const impacts = g.effects.filter(fx => fx.age === 0)
        assert.ok(impacts.length > 0)
        const unique = new Set()
        for (const fx of impacts) {
          const id = `${fx.x},${fx.y}`
          assert.ok(!unique.has(id))
          unique.add(id)
          const brick = g.bricks.find(item => item.x === fx.x && item.y === fx.y)
          if (brick) {
            assert.equal(brick.hp, 1)
            armored = true
          }
          score += fx.points
          streak ||= fx.points > 10
        }
        assert.equal(g.score, score)
      }
    }
    assert.equal(g.phase, 'won')
    assert.equal(g.level, 3)
    assert.equal(g.lives, 3)
    assert.ok(armored && streak && left && right)
    g.reset()
    assert.equal(g.level, 1)
    assert.equal(g.score, 0)
    g.dispose()
  })
}
