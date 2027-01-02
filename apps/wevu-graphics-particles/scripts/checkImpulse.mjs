import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createWasmDenseWorld3D } from '@wevu/pixijs/physics-wasm'
import { compareImpulses } from '../benchmark/impulseTrial.ts'
import { solverOptions } from '../benchmark/solverBreakdown.ts'

const ordinary = new WebAssembly.Module(readFileSync(new URL(import.meta.resolve('@wevu/pixijs/dense3d-large.wasm'))))
const candidate = new WebAssembly.Module(readFileSync(new URL('../benchmark/sequential.wasm', import.meta.url)))
const dt = 1 / 60
function scene(iterations = 4, module = candidate) {
  const instance = new WebAssembly.Instance(module)
  const kernel = instance.exports
  const world = createWasmDenseWorld3D(instance, { iterations })
  const stats = kernel.sequentialStats && new Uint32Array(kernel.memory.buffer, kernel.sequentialStats(), 9)
  return { world, kernel, stats }
}
function close(actual, expected, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} not within ${tolerance} of ${expected}`)
}

test('elastic transfer through a touching chain conserves momentum and kinetic energy without a second bounce', () => {
  const { world, kernel, stats } = scene()
  const balls = [-1, 0, 1].map(x => world.add({ position: [x, 0, 0], velocity: [x === -1 ? 1 : 0, 0, 0], radius: 0.5, restitution: 1, friction: 0 }))
  world.instanceStream(0, 'pose')
  kernel.setSequential(1)
  world.advance(dt)
  assert.equal(stats[0], 1)
  close(balls[2].velocity[0], 1)
  close(balls.reduce((sum, b) => sum + b.velocity[0], 0), 1)
  close(balls.reduce((sum, b) => sum + Math.hypot(...b.velocity) ** 2, 0), 1)
  assert.equal(world.stats.contacts, 2)
})

test('diagonal sliding uses a single Coulomb disk and transfers angular impulse on both axes', () => {
  const { world, kernel, stats } = scene()
  world.add({ mass: 0, halfSize: [4, 0.5, 4], position: [0, -0.5, 0], friction: 0.25 })
  const b = world.add({ position: [0, 0.5, 0], velocity: [5, -1, 5], radius: 0.5, friction: 0.25, restitution: 1 })
  world.instanceStream(1, 'pose')
  kernel.setSequential(1)
  world.advance(dt)
  assert.equal(stats[0], 1)
  close(Math.hypot(5 - b.velocity[0], 5 - b.velocity[2]), 0.25)
  close(b.velocity[1], 0)
  close(b.angularVelocity[0], -b.angularVelocity[2])
  assert.ok(Math.abs(b.angularVelocity[0]) > 0.2)
  assert.ok(b.position[1] >= 0.49999)
})

for (const y of [1.36, 1.48]) {
  test(`a contact created by projection transfers impulse and repairs penetration at y=${y}`, () => {
    const { world, kernel, stats } = scene()
    world.add({ position: [0, -0.5, 0], mass: 0, halfSize: [6, 0.5, 1] })
    const a = world.add({ position: [0, 0.23, 0], velocity: [0, 0.5, 0], radius: 0.5 })
    const b = world.add({ position: [0, y, 0], radius: 0.5 })
    world.instanceStream(1, 'pose')
    kernel.setSequential(1)
    world.advance(dt)
    assert.equal(stats[5], 1)
    assert.ok(stats[6] > 0 && b.velocity[1] > 0)
    assert.ok(a.position[1] > 0.48 && b.position[1] - a.position[1] > 0.99)
  })
}

test('five supported boxes retain multiple anchors and remain stacked for 360 fixed steps', () => {
  const { world, kernel, stats } = scene(8)
  world.add({ mass: 0, halfSize: [10, 0.5, 10], position: [0, -0.5, 0] })
  const stack = Array.from({ length: 5 }, (_, i) => world.add({ position: [0, i + 0.5, 0], halfSize: [0.5, 0.5, 0.5] }))
  world.instanceStream(1, 'pose')
  world.setDynamics(-9.8, 0, 0.5)
  kernel.setSequential(1)
  for (let i = 0; i < 360; i++) {
    world.advance(dt)
    assert.equal(stats[0], 1)
    if (i >= 300) {
      for (const [j, body] of stack.entries()) {
        close(body.position[1], j + 0.5, 0.01)
        assert.ok(Math.hypot(body.position[0], body.position[2]) < 0.001)
        assert.ok(Math.hypot(...body.velocity) < 0.2)
      }
    }
  }
  assert.ok(stats[4] >= 20 && stats[3] === 5)
})

test('overflow is transactional; the sorted sweep, counters, pose and body slots match the standard kernel', () => {
  function crowded(module) {
    const { world, kernel, stats } = scene(4, module)
    for (let i = 0; i < 120; i++) {
      world.add({ position: [0, 0, i / 500], radius: 0.5, velocity: [0, 0, 1 - i / 60] })
    }
    const pose = world.instanceStream(0, 'pose')
    kernel.setSequential?.(1)
    world.advance(dt)
    const state = new Uint32Array(kernel.memory.buffer, kernel.state(), world.size * 64)
    return { stats, state, pose, counters: world.stats }
  }
  const a = crowded(ordinary)
  const b = crowded(candidate)
  assert.deepEqual([...b.stats.slice(0, 3)], [0, 1, 0])
  assert.deepEqual(b.counters, a.counters)
  assert.deepEqual(b.state, a.state)
  assert.deepEqual(b.pose, a.pose)
})

test('disabled, traced and profiled steps stay exact, then batched steps resume SI without growing memory', () => {
  const { world, kernel, stats } = scene()
  const a = world.add({ position: [0, 0, 0], radius: 1 })
  world.add({ position: [2, 0, 0], radius: 1 })
  const pose = world.instanceStream(0, 'pose')
  world.advance(dt)
  assert.deepEqual([...stats], Array.from({ length: 9 }).fill(0))
  kernel.setSequential(1)
  const contacts = world.contactPoints(true)
  world.advance(dt)
  assert.equal(stats[2], 1)
  assert.equal(contacts[0], 1)
  world.contactPoints(false)
  world.advance(dt, { integrate: 0, solve: 0, pack: 0 })
  assert.equal(stats[2], 1)
  a.impulse(0, 2, 0)
  world.advance(2 * dt)
  assert.equal(stats[0], 2)
  close(pose[1], a.position[1])
  assert.equal(kernel.memory.buffer.byteLength, 4194304)
  assert.throws(() => kernel.memory.grow(1), RangeError)
})

test('full-size paired control reproduces exact simulation and accounts for each SI step and final depth', () => {
  const job = compareImpulses([new WebAssembly.Instance(ordinary), new WebAssembly.Instance(candidate)], solverOptions(false))
  let result = job.next()
  while (!result.done) {
    result = job.next()
  }
  assert.equal(result.value.done, 181)
  const text = result.value.line
  assert.match(text, /SI 20\/20 步 · 容量回退 0 · 模式回退 0/)
  assert.match(text, /末态检查通过/)
  assert.match(text, /末态摘要 47074535/)
  const depths = [...text.matchAll(/穿透 P99\/峰值 ([\d.]+) \/ ([\d.]+)/g)]
  assert.equal(depths.length, 2)
  for (const [, p99, peak] of depths) {
    assert.ok(Number(p99) < 0.01 && Number(peak) < 0.05)
  }
  const diff = Number(/相对差 ([-\d.]+)%/.exec(text)?.[1])
  assert.ok(Math.abs(diff) < 5)
})
