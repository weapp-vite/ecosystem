import assert from 'node:assert/strict'
import { test } from 'node:test'
import { capacity, createNight } from '../src/engines/firefly/game.ts'

const dt = 1 / 60

test('night: defend three full waves with pickups, freeze after dawn, and reset', () => {
  const g = createNight(1)
  g.start()
  for (let i = 0; i < 3600; i++) {
    const a = i / 67
    g.moveTo(170 + 126 * Math.cos(a), 230 + 160 * Math.sin(a))
    g.advance(dt)
    assert.ok(1 + g.enemies.length + g.shots.length + g.drops.length + g.sparks.length <= capacity)
    if (i === 1199 || i === 2399) {
      assert.equal(g.wave, i === 1199 ? 2 : 3)
    }
  }
  assert.equal(g.phase, 'won')
  assert.equal(g.remaining, 0)
  assert.ok(g.kills > 0 && g.power > 1 && g.hp > 0)
  const x = g.player.x
  g.moveTo(14, 14)
  g.advance(dt)
  assert.equal(g.player.x, x)
  g.start()
  assert.equal(g.hp, 5)
  assert.equal(g.score, 0)
  assert.equal(g.remaining, 60)
  assert.equal(g.power, 1)
  assert.equal(g.shots.length + g.sparks.length, 0)
  g.dispose()
  assert.equal(g.enemies.length + g.drops.length, 0)
})

test('night: repeated enemy contact respects immunity and idle play ends before dawn', () => {
  const g = createNight(1)
  g.start()
  for (let i = 0; i < 3600 && g.phase === 'playing'; i++) {
    const before = g.hp
    const protectedFrame = g.invulnerable > dt
    g.advance(dt)
    assert.ok(g.hp >= before - (protectedFrame ? 0 : 1))
    if (g.hp < before) {
      assert.ok(g.invulnerable > 0)
    }
  }
  assert.equal(g.phase, 'lost')
  assert.equal(g.hp, 0)
  assert.ok(g.remaining > 0 && g.kills > 0)
})

test('night: diagonal input is capped and release stops motion', () => {
  const g = createNight(4)
  g.start()
  g.moveTo(290, 350)
  for (let i = 0; i < 20; i++) {
    g.advance(dt)
  }
  assert.ok(Math.hypot(g.player.vx, g.player.vy) <= 165 + 1e-9)
  assert.ok(g.player.x > 190 && g.player.y > 250)
  const { x, y } = g.player
  g.stop()
  for (let i = 0; i < 40; i++) {
    g.advance(dt)
  }
  assert.deepEqual([g.player.x, g.player.y], [x, y])
  assert.equal(g.tracking, false)
})

test('night: reaches a held finger without overshoot, then follows its new position', () => {
  const g = createNight(4)
  g.start()
  for (const [x, y] of [[206, 250], [180, 220]]) {
    g.moveTo(x, y)
    for (let i = 0; i < 30; i++) {
      g.advance(dt)
    }
    assert.deepEqual([g.player.x, g.player.y, g.player.vx, g.player.vy], [x, y, 0, 0])
    assert.equal(g.tracking, true)
  }
})
