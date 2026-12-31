import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHarbor, docks, maxPull, pivot, reach, side } from '../src/engines/flight/harbor.ts'

function fire(game, pull) {
  game.aim(pull)
  game.release()
  for (let i = 0; i < 240 && game.phase === 'swing'; i++) {
    game.advance(1 / 60)
    const [x, y, z] = game.hammer.position
    assert.ok(Math.abs(Math.hypot(x, y - pivot[1], z) - reach) < 0.02)
  }
}

test('harbor: sleeping towers survive a weak shot; a full swing drops each gold crate', () => {
  const game = createHarbor()
  for (let level = 0; level < docks.length; level++) {
    game.reset(level)
    assert.ok(game.crates.every(crate => crate.sleeping))
    const start = game.target.position[1]
    fire(game, 0.1)
    assert.equal(game.phase, 'miss')
    assert.equal(game.target.position[1], start)
    game.reset()
    fire(game, maxPull)
    assert.equal(game.phase, 'clear')
    assert.ok(game.target.position[1] <= start - side)
    assert.equal(game.target.sleeping, false)
  }
})

test('harbor: a shot that clears the first dock fails at the fortress; reset restores the aim and hammer', () => {
  const game = createHarbor()
  fire(game, 1.05)
  assert.equal(game.phase, 'clear')
  game.reset(2)
  fire(game, 1.05)
  assert.equal(game.phase, 'miss')
  game.reset()
  assert.equal(game.phase, 'aim')
  assert.equal(game.level, 2)
  assert.deepEqual(game.hammer.velocity, [0, 0, 0])
})
