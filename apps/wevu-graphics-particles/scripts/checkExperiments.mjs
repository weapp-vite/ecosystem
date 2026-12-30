import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createExperiment } from '../src/engines/physics/experiments.ts'

function setup(index) {
  const updates = []
  const scene = createExperiment(index, text => updates.push(text))
  function advance(frames) {
    for (let i = 0; i < frames; i++) {
      scene.tick(1 / 60)
    }
  }
  return { scene, advance, updates }
}

test('pinball scores on contact, drains and relaunches with working flippers', () => {
  const { scene, updates, advance } = setup(0)
  advance(600)
  assert.ok(updates.includes('10 分'))
  assert.match(updates.at(-1), /落袋/)
  scene.action()
  assert.equal(updates.at(-1), '0 分')
  const ball = scene.bodies.at(-1)
  for (const x of [60, 260]) {
    scene.world.move(ball, x, 245)
    scene.touch('start', x, 280)
    assert.ok(ball.vy < 0 && (x - 160) * ball.vx < 0)
    scene.touch('end', x, 280)
  }
})

test('spring drag holds the bob, releases on cancel and changes damping', () => {
  const { scene, updates, advance } = setup(1)
  scene.touch('start', 40, 60)
  scene.touch('move', 120, 250)
  advance(30)
  const bob = scene.bodies[1]
  assert.equal(bob.y, 250)
  scene.touch('cancel', 0, 0)
  advance(10)
  assert.ok(bob.y < 250)
  scene.alternate()
  assert.equal(updates.at(-1), '无阻尼')
  scene.action()
  assert.equal(bob.x, 266)
})

test('rope constrains dragging, releases and reconnects', () => {
  const { scene, advance } = setup(2)
  const [pivot, bob] = scene.bodies
  const distance = () => Math.hypot(bob.x - pivot.x, bob.y - pivot.y)
  scene.touch('start', 160, 300)
  scene.touch('end', 160, 300)
  assert.ok(Math.abs(distance() - 154) < 1e-6)
  scene.action()
  advance(15)
  assert.ok(distance() > 154)
  scene.action()
  advance(60)
  assert.ok(distance() <= 154 + 1e-6)
})

test('settled stack can be knocked down and accepts a new box only in an empty lane', () => {
  const { scene, advance } = setup(3)
  advance(180)
  assert.ok(scene.bodies.every(b => b.sleeping))
  const top = scene.bodies.at(-1)
  scene.touch('start', top.x, top.y)
  assert.ok(!top.sleeping && top.angularVelocity !== 0)
  scene.touch('start', 30, 130)
  scene.touch('start', 30, 130)
  assert.equal(scene.bodies.length, 15)
  scene.action()
  advance(60)
  assert.ok(scene.bodies.every(b => b.x > 0 && b.x < 320 && b.y > 0 && b.y < 320))
})

test('same shot rebounds under CCD and crosses a thin wall without CCD', () => {
  const { scene, advance, updates } = setup(4)
  scene.touch('start', 20, 110)
  advance(60)
  assert.equal(updates.at(-1), '已反弹')
  assert.ok(scene.bodies[1].vx < 0)
  scene.alternate()
  advance(60)
  assert.equal(updates.at(-1), '已穿墙')
  assert.equal(scene.bodies[1].y, 110)
  assert.ok(scene.bodies[1].x > scene.bodies[0].x)
})
