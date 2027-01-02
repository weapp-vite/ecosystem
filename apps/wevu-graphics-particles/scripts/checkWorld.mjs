import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createGameLevel, createLevelEditor, createLevelView, createSceneManager, readLdtkMap, readTiledMap } from '@wevu/pixijs/world'

const src = readFileSync(new URL('../benchmark/world/harbor.json', import.meta.url), 'utf8')
const editor = createLevelEditor(src)
const dest = editor.asset.objects.find(o => o.id === 'port')
const before = createGameLevel(src)
assert.ok(before.moveTo(dest))
assert.ok(before.path.some(p => p.x === 5 && p.y === 5))
editor.select('hero')
editor.move({ x: 2, y: 3 })
const events = []
const game = createGameLevel(editor.exportScene(), e => events.push(e.name))
const scenes = createSceneManager()
scenes.push(game)
const view = createLevelView(576, 384)
view.sample(game)
const player = view.project(game.position, 0.7)
assert.equal(view.pick(player.x, player.y), 'hero')
assert.ok(game.tap('lock'))
assert.ok(game.moveTo(dest))
assert.ok(game.path.some(p => p.x === 5 && p.y === 2))
for (let i = 0; i < 360; i++) {
  scenes.update(1 / 60)
}
assert.equal(game.status, 'arrived')
assert.equal(events[0], '开闸')
assert.ok(events.includes('拾取星晶'))
assert.ok(events.includes('送达驿站'))
assert.equal(game.position.x, dest.x)
assert.equal(game.position.y, dest.y)
scenes.dispose()
before.dispose()
console.log(`World: ${events.join(' → ')}`)

for (const [file, read] of [['coast', readTiledMap], ['tidal', readLdtkMap]]) {
  const map = read(JSON.parse(readFileSync(new URL(`../benchmark/world/${file}.json`, import.meta.url), 'utf8')))
  const project = createLevelEditor(src)
  project.importMap(map)
  const level = createGameLevel(project.exportScene())
  const board = createLevelView(576, 384)
  board.sample(level)
  const p = board.project(level.position, 0.7)
  assert.equal(board.pick(p.x, p.y), 'hero')
  assert.equal(level.asset.map.layers.length, 2)
  assert.equal(level.cost(5, 1), 0)
  assert.ok(level.tap('lock'))
  assert.ok(level.moveTo(dest))
  level.update(20)
  assert.equal(level.status, 'arrived')
  console.log(`${file}: ${map.orientation}, ${level.asset.map.layers.map(l => l.name).join(' / ')} → ${level.position.x},${level.position.y}`)
  level.dispose()
}
