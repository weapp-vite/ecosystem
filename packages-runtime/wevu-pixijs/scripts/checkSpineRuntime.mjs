import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { resolve } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { createSpineRuntime2D } from '@wevu/pixijs/studio/runtime-rig'

// 使用调用方安装的 4.2 ESM 入口；不下载也不发布运行时、编辑器和示例资产。
const spine = await import(process.argv[2] ? pathToFileURL(resolve(process.argv[2])).href : '@esotericsoftware/spine-core')
const atlas = new spine.TextureAtlas(`shapes.png
size: 64, 32
filter: Linear, Linear
panel
bounds: 0, 0, 32, 32
flag
bounds: 32, 0, 32, 32
`)
const image = { width: 64, height: 32 }
const attachments = new spine.AtlasAttachmentLoader(atlas)
const data = new spine.SkeletonJson(attachments).readSkeletonData({
  skeleton: { spine: '4.2.0' },
  bones: [{ name: 'base' }],
  slots: [{ name: 'art', bone: 'base', attachment: 'panel' }],
  skins: [{
    name: 'default',
    attachments: {
      art: {
        panel: { type: 'region', width: 32, height: 32 },
        flag: { type: 'mesh', uvs: [0, 0, 1, 0, 1, 1], triangles: [0, 1, 2], vertices: [-5, 0, 5, 0, 5, -10], hull: 3 },
      },
    },
  }],
  animations: {
    up: { bones: { base: { translate: [{}, { time: 1, y: 24 }] } } },
    down: { bones: { base: { translate: [{ y: -8 }, { time: 1, y: -20 }] } } },
  },
})
let pages = 0
function make(data) {
  const body = new spine.Skeleton(data)
  body.updateWorldTransform(spine.Physics.reset)
  const state = new spine.AnimationState(new spine.AnimationStateData(data))
  const rig = createSpineRuntime2D(spine, body, state, (name) => {
    pages++
    assert.equal(name, 'shapes.png')
    return image
  })
  return { rig, state, body }
}
const { rig, state, body } = make(data)
const slot = rig.slots[0]
const panel = slot.mesh
const y = panel.positions[1]
assert.equal(panel.triangles.length, 6)
state.data.setMix('up', 'down', 0.25)
state.setAnimation(0, 'up', false)
state.addAnimation(0, 'down', false, 0.5)
rig.advance(0.5)
assert.equal(slot.mesh, panel)
assert.ok(Math.abs(panel.positions[1] - y + 12) < 1e-4)
rig.advance(0.1)
rig.advance(0.1)
assert.equal(state.getCurrent(0).animation.name, 'down')
assert.equal(state.getCurrent(0).mixingFrom.animation.name, 'up')
assert.ok(Math.abs(panel.positions[1] - y + body.bones[0].worldY) < 1e-4)
body.setAttachment('art', 'flag')
rig.sync()
assert.deepEqual(Array.from(slot.mesh.triangles), [0, 1, 2])
assert.equal(slot.sprite.frame.x, 32)
assert.deepEqual(Array.from(slot.mesh.uvs), [0, 0, 1, 0, 1, 1])
const x = slot.mesh.positions[0]
body.slots[0].deform.push(-2, 0, 5, 0, 5, -10)
rig.sync()
assert.ok(Math.abs(slot.mesh.positions[0] - x - 3) < 1e-5)
body.setAttachment('art', null)
rig.sync()
assert.equal(slot.sprite, undefined)
body.setAttachment('art', 'panel')
rig.sync()
assert.equal(slot.mesh, panel)
assert.equal(pages, 1)
assert.throws(() => rig.advance(-1), RangeError)

// 原创单骨单插槽二进制样本，经过实际 SkeletonBinary 而非 JSON 路径。
const bytes = []
function string(value) {
  bytes.push(value.length + 1, ...Buffer.from(value))
}
function floats(...values) {
  const b = Buffer.alloc(4)
  for (const value of values) {
    b.writeFloatBE(value)
    bytes.push(...b)
  }
}
floats(0, 0)
string('4.2.0')
floats(0, 0, 32, 32, 100)
bytes.push(0, 1)
string('panel')
bytes.push(1)
string('base')
floats(0, 7, 11, 1, 1, 0, 0, 0)
bytes.push(0, 0, 1)
string('art')
bytes.push(0, 255, 255, 255, 255, 255, 255, 255, 255, 1, 0, 0, 0, 0, 0)
bytes.push(1, 0, 1, 1, 0)
floats(0, 0, 1, 1, 32, 32)
bytes.push(0, 0, 0)
const binary = new spine.SkeletonBinary(attachments).readSkeletonData(Uint8Array.from(bytes))
const points = make(binary).rig.slots[0].mesh.positions
assert.equal(points.length, 8)
assert.ok(Math.abs(Math.min(points[0], points[2], points[4], points[6]) + 9) < 1e-4)
assert.ok(Math.abs(Math.min(points[1], points[3], points[5], points[7]) + 27) < 1e-4)
console.log('Spine 4.2: JSON, binary, queued mix, deform, attachment switching and atlas cache passed')
