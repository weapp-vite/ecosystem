import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createBridge } from '../src/engines/bridge/game.ts'

import { grabRail } from '../src/engines/bridge/rails.ts'
import { canvasTouch } from '../src/engines/canvasTouch.ts'

const module = new WebAssembly.Module(readFileSync(new URL(import.meta.resolve('@wevu/pixijs/physics.wasm'))))
const sources = {
  wasm: () => WebAssembly.instantiate(module),
  ts: () => Promise.reject(new Error('WASM unavailable')),
}
function step(game, count) {
  for (let i = 0; i < count; i++) {
    game.advance(1 / 120)
  }
}

for (const [backend, load] of Object.entries(sources)) {
  test(`${backend}: unsupported crossing fails, retries do not duplicate points, three deliveries win`, async () => {
    const game = await createBridge(load)
    assert.equal(game.backend, backend)
    game.launch()
    step(game, 300)
    assert.equal(game.phase, 'failed')
    assert.ok(game.ball.y >= 463)
    assert.equal(game.score, 0)
    game.next()
    let expected = 0
    for (const [index, settings] of [[0.625, 0.625], [0.5, 0.75], [0.75, 0.5]].entries()) {
      assert.equal(game.phase, 'setup')
      assert.equal(game.level, index + 1)
      assert.ok(game.stars.every(s => !s.taken))
      settings.forEach((value, i) => game.adjust(i, value))
      step(game, 120)
      assert.ok(game.tips.every(tip => Math.abs(tip.y - 326) < 3))
      game.launch()
      step(game, 60)
      assert.ok(game.ball.x > 56 && game.ball.x < 170)
      assert.equal(game.score, expected)
      game.launch()
      step(game, 1380)
      assert.equal(game.phase, index === 2 ? 'won' : 'clear')
      assert.ok(game.ball.x >= 296 && Math.abs(game.ball.y - 309) <= 2)
      const collected = game.stars.filter(s => s.taken).length
      assert.ok(collected >= 2)
      expected += 100 + collected * 30
      assert.equal(game.score, expected)
      game.retry()
      step(game, 15)
      assert.equal(game.score, expected)
      game.next()
    }
    assert.equal(game.phase, 'setup')
    assert.equal(game.level, 1)
    assert.equal(game.score, 0)
    game.dispose()
    game.launch()
    assert.equal(game.decks.length, 0)
  })

  test(`${backend}: drag changes tension without teleporting, pivots hold and in-flight input works`, async () => {
    const game = await createBridge(load)
    step(game, 120)
    const low = game.tips[0].y
    game.lift(0, 285)
    assert.equal(game.tips[0].y, low)
    step(game, 120)
    assert.ok(game.tips[0].y < low - 60)
    for (let cycle = 0; cycle < 16; cycle++) {
      game.adjust(0, cycle % 2 ? 5 : -1)
      game.adjust(1, 1 - game.settings[0])
      step(game, 45)
      for (const [i, deck] of game.decks.entries()) {
        const arm = (i ? 1 : -1) * deck.width / 2
        assert.ok(Math.abs(deck.x + arm * Math.cos(deck.angle) - (i ? 284 : 56)) < 0.1)
        assert.ok(Math.abs(deck.y + arm * Math.sin(deck.angle) - 326) < 0.1)
        const tip = game.tips[i]
        assert.ok(Math.hypot(tip.x - (i ? 190 : 150), tip.y - 166) < 232.1)
      }
    }
    game.retry()
    game.launch()
    step(game, 12)
    game.adjust(0, 0.625)
    game.adjust(1, 0.625)
    step(game, 40)
    assert.ok(game.tips[0].y < low - 20)
    game.retry()
    assert.equal(game.phase, 'setup')
    assert.equal(game.remaining, 12)
    assert.equal(game.ball.x, 26)
    game.dispose()
  })
}

test('canvas drag follows the captured touch through empty change lists and releases on empty end', () => {
  const start = { identifier: 0, x: 115, y: 503 }
  const moved = { ...start, x: 222 }
  const other = { identifier: 7, x: 180, y: 553 }
  assert.equal(canvasTouch('start', { touches: [start] }, undefined), start)
  assert.equal(canvasTouch('move', { changedTouches: [], touches: [other, moved] }, 0), moved)
  assert.equal(canvasTouch('move', { changedTouches: { length: 1, 0: moved } }, 0), moved)
  assert.equal(canvasTouch('end', { changedTouches: [other], touches: [moved] }, 0), undefined)
  assert.equal(canvasTouch('end', { changedTouches: [], touches: [] }, 0), null)
  assert.equal(canvasTouch('move', { changedTouches: [other] }, undefined), undefined)
  assert.equal(canvasTouch('start', { changedTouches: [other] }, undefined), other)
})

test('single canvas touch without identifier remains draggable without borrowing a second finger', () => {
  const point = { x: 222, y: 553 }
  assert.equal(canvasTouch('move', { touches: [point] }, -1), point)
  assert.equal(canvasTouch('move', { touches: [point, { x: 42, y: 503 }] }, -1), undefined)
  assert.equal(canvasTouch('end', { changedTouches: [point] }, -1), point)
})

test('grab only the painted knob and preserve the finger offset for the full drag', () => {
  const settings = [0.45, 0.36]
  assert.equal(grabRail(settings, 110, 503), undefined)
  assert.equal(grabRail(settings, 193, 528), undefined)
  assert.equal(grabRail(settings, 212, 521), undefined)
  const left = grabRail(settings, 205, 503)
  assert.equal(left.side, 0)
  assert.equal(left.at(205), 0.45)
  assert.ok(Math.abs(left.at(227) - 0.55) < 1e-9)
  const right = grabRail(settings, 173, 553)
  assert.equal(right.side, 1)
  assert.equal(right.at(-10), 0)
  assert.equal(right.at(400), 1)
})
