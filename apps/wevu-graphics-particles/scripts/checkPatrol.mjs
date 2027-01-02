import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createLevelEditor, createLevelView, readTiledMap } from '@wevu/pixijs/world'
import { createWatch } from '../benchmark/world/night.ts'

function json(path) {
  return JSON.parse(readFileSync(new URL(`../benchmark/world/${path}.json`, import.meta.url), 'utf8'))
}
const editor = createLevelEditor(json('harbor'))
editor.importMap(readTiledMap(json('coast')))
const watch = createWatch(editor.asset, json('night'))
const { game, guards } = watch
const view = createLevelView(576, 384)
function advance(seconds) {
  for (let i = 0; i < seconds * 30; i++) {
    game.update(1 / 30)
    for (const a of guards) {
      assert.ok(game.cost(Math.round(a.position.x), Math.round(a.position.y)) > 0)
      for (const b of guards) {
        if (a !== b) {
          assert.ok(Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y) >= 0.6 - 1e-8)
        }
      }
    }
  }
}
advance(0.25)
assert.ok(guards[0].position.x > 3)
assert.equal(guards[0].mode, 'patrol')
watch.hide(false)
advance(0.25)
assert.equal(guards[0].targetId, 'hero')
watch.hide(true)
advance(0.25)
assert.equal(guards[0].mode, 'search')
const phases = new Set()
for (let i = 0; i < 100; i++) {
  advance(0.1)
  phases.add(guards[0].mode)
}
assert.deepEqual([...phases], ['search', 'return', 'patrol'])
assert.equal(watch.lureAt({ x: 5, y: 2 }), false)
watch.toggleMesh()
const before = watch.guides.length
assert.ok(before > 0)
assert.ok(game.tap('lock'))
assert.ok(watch.opened)
assert.ok(watch.lureAt({ x: 3, y: 3 }))
advance(0.1)
assert.equal(guards[0].targetId, 'beacon')
view.sample(game, { guides: watch.guides })
const point = view.project(guards[0].position, 0.46)
assert.equal(view.pick(point.x, point.y), 'A')
assert.ok(game.moveTo({ x: 9, y: 1 }))
advance(5)
assert.equal(watch.beaconTime, 0)
assert.equal(watch.delivered, true)
assert.equal(game.status, 'arrived')
console.log(`Patrol: chase → ${[...phases].join(' → ')}; beacon, gate, ${watch.regions} regions, ${watch.notice}`)
game.dispose()
assert.equal(guards.length, 0)
