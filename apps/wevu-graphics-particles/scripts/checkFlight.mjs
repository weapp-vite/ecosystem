import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createFlight } from '../src/engines/flight/game.ts'

test('flight: fast lateral crossing hits before the gate, then cannot cost another shield', () => {
  const game = createFlight()
  game.start()
  game.advance(1.8)
  game.steer(1.52, -0.9)
  game.advance(0.01)
  assert.equal(game.passed, 0)
  assert.equal(game.struck, true)
  assert.ok(game.debrisTime > 0)
  assert.equal(game.shields, 1)
  assert.ok(game.x < 1.52)
  game.steer(0, -0.9)
  game.advance(0.1)
  assert.equal(game.passed, 1)
  assert.ok(game.shards[0].body.velocity[0] < 0 && game.shards[1].body.velocity[0] > 0)
  assert.ok(game.shards.every(({ body }) => Math.hypot(...body.rotation) > 0.001))
  assert.equal(game.shields, 1)
  assert.equal(game.score, 0)
  game.advance(2)
  assert.equal(game.phase, 'lost')
  game.start()
  assert.equal(game.shields, 3)
  assert.equal(game.struck, false)
  assert.equal(game.debrisTime, 0)
  game.advance(2)
  assert.equal(game.score, 100)
})

test('flight: fly through every gate center at 60 Hz', () => {
  const game = createFlight()
  game.start()
  for (let i = 0; i < 3600 && game.phase === 'flying'; i++) {
    const gate = game.gates[game.passed]
    game.steer(gate.x, gate.y)
    game.advance(1 / 60)
  }
  assert.equal(game.phase, 'won')
  assert.equal(game.shields, 3)
  assert.equal(game.streak, 24)
})
