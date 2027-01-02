import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createVfxEditor, createVfxPlayer } from '@wevu/pixijs/vfx'

const editor = createVfxEditor(readFileSync(new URL('../benchmark/vfx/nebula.json', import.meta.url), 'utf8'))
const pixels = frame => frame.data.slice(0, frame.count * 8)
editor.seek(54)
const before = pixels(editor.preview)
assert.ok(editor.preview.batches.every(layer => layer.count > 0))
editor.key({ x: 240, y: 100, speed: 100 })
editor.moveKey(55)
editor.putNode({ id: 'violet', kind: 'color', value: [0.7, 0.32, 1], x: 0.4, y: 0.5 })
editor.connect('violet', 'blend', 'a')
editor.output('violet', 'color')
assert.notDeepEqual(pixels(editor.preview), before)
const project = editor.exportScene()
const player = createVfxPlayer(project)
for (const frame of [55, 133, 54, 0, 150, 55]) {
  editor.seek(frame)
  const copy = player.seek(frame)
  assert.deepEqual(pixels(copy), pixels(editor.preview))
  assert.ok(copy.data.subarray(0, copy.count * 8).every(Number.isFinite))
  assert.equal(copy.count, copy.batches.reduce((n, layer) => n + layer.count, 0))
  assert.ok(copy.count <= player.capacity)
}
assert.equal(player.frame.data[6], 1)
assert.throws(() => editor.connect('blend', 'blend', 'a'))
assert.equal(editor.exportScene(), project)
console.log(`VFX: ${player.project.layers.length} layers, ${player.frame.count} particles at frame 55; seek, graph, export and replay OK`)
