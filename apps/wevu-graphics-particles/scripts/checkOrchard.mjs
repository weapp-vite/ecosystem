import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createOrchard, radii } from '../src/engines/orchard/game.ts'

const binary = new WebAssembly.Module(readFileSync(new URL(import.meta.resolve('@wevu/pixijs/physics.wasm'))))
const loaders = {
  wasm: () => WebAssembly.instantiate(binary),
  ts: () => Promise.reject(new Error('WASM unavailable')),
}

for (const [backend, load] of Object.entries(loaders)) {
  test(`${backend}: first delivery merges once and respects cooldown and walls`, async () => {
    const game = await createOrchard(load, () => 0)
    assert.equal(game.backend, backend)
    const before = game.fruits.length
    assert.ok(game.drop())
    assert.equal(game.drop(), false)
    game.advance(0.25)
    assert.equal(game.ready, false)
    game.advance(0.75)
    assert.equal(game.score, 20)
    assert.equal(game.fruits.length, before)
    assert.ok(game.fruits.some(f => f.level === 2 && Math.abs(f.body.x - 170) < 1))
    assert.equal(game.effects[0].points, 20)
    game.move(-100)
    assert.equal(game.aim, 12 + radii[game.current])
    game.move(1000)
    assert.equal(game.aim, 328 - radii[game.current])
    game.advance(1)
    assert.equal(game.effects.length, 0)
    assert.equal(game.score, 20)
    game.dispose()
    assert.equal(game.drop(), false)
    assert.equal(game.fruits.length, 0)
  })

  test(`${backend}: conservation through chains, timed overflow, clean restart`, async () => {
    let turn = 0
    const game = await createOrchard(load, () => [0.1, 0.35, 0.6, 0.86][turn++ % 4])
    const value = () => game.fruits.reduce((total, f) => total + 2 ** f.level, 0)
    const initial = value()
    let expected = initial
    let warning = false
    for (let i = 0; i < 240 && !game.over; i++) {
      game.move(30 + (i * 53) % 280)
      const level = game.current
      if (game.drop()) {
        expected += 2 ** level
      }
      game.advance(0.5)
      // 西瓜成对寄出时，场内总量只会减少 512 个最小单位的整数倍。
      assert.ok(value() <= expected && (expected - value()) % 512 === 0)
      if (game.danger > 0 && game.danger < 1) {
        warning = true
      }
    }
    assert.ok(warning && game.over && game.score > 20)
    assert.equal(game.drop(), false)
    const score = game.score
    game.advance(1)
    assert.equal(game.score, score)
    game.reset()
    assert.ok(game.ready && !game.over)
    assert.equal(game.score, 0)
    assert.equal(game.danger, 0)
    assert.equal(value(), initial)
    assert.ok(game.drop())
    game.advance(1)
    assert.equal(game.score, 20)
    game.dispose()
  })
}
