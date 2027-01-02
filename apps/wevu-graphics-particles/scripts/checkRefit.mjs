import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createWasmDenseWorld3D } from '@wevu/pixijs/physics-wasm'
import { compareRefit } from '../benchmark/refitTrial.ts'
import { solverOptions } from '../benchmark/solverBreakdown.ts'

const original = new WebAssembly.Module(readFileSync(new URL('../benchmark/sequential.wasm', import.meta.url)))
const incremental = new WebAssembly.Module(readFileSync(new URL('../benchmark/incremental.wasm', import.meta.url)))
const dt = 1 / 60

function start(mode, items) {
  const vm = new WebAssembly.Instance(incremental)
  const k = vm.exports
  const world = createWasmDenseWorld3D(vm, { iterations: 4 })
  const bodies = items.map(item => world.add(item))
  const pose = world.instanceStream(0, 'pose')
  const stats = new Uint32Array(k.memory.buffer, k.sequentialStats(), 14)
  k.setSequential(1)
  assert.equal(k.setIncremental(mode), 0)
  return { world, bodies, stats, pose, k }
}

test('a pushed body crosses a secondary cell and transfers momentum to a previously separated neighbor', () => {
  const items = [
    { position: [-0.44, 0, 0], halfSize: [0.5, 1, 1], mass: 0 },
    { position: [0.46, 0, 0], velocity: [0.5, 0, 0], radius: 0.5 },
    { position: [1.54, 0, 0], radius: 0.5 },
    { position: [0, 0, 5], mass: 0, radius: 0.2 },
  ]
  const live = start(7, items)
  const rebuilt = start(9, items)
  live.world.advance(dt)
  rebuilt.world.advance(dt)
  assert.equal(live.stats[9], 2)
  assert.ok(live.stats[10] < rebuilt.stats[10])
  assert.equal(live.stats[5], 1)
  assert.ok(live.bodies[2].velocity[0] > 0)
  assert.deepEqual(live.pose, rebuilt.pose)
})

test('crossing an intervening primary rank does not hide a new collision behind its larger low bound', () => {
  const items = [
    { position: [0.2, 0, 0], radius: 0.2 },
    { position: [0.61, 0.65, 0], radius: 0.2, mass: 0 },
    { position: [0.65, 0, 0], radius: 0.2, velocity: [-0.2, 0, 0] },
    { position: [1.28, 0, 0], halfSize: [0.5, 0.5, 0.5], mass: 0 },
    { position: [8, 0, 0], radius: 0.2, mass: 0 },
  ]
  const { world, bodies, stats } = start(7, items)
  world.advance(dt)
  assert.equal(stats[9], 2)
  assert.equal(stats[5], 1)
  assert.ok(bodies[0].velocity[0] < 0)
  assert.ok(bodies[2].position[0] - bodies[0].position[0] > 0.39)
})

test('the last projection can close a gap left open at the midpoint of a four-ball chain', () => {
  const items = [-1.08, 0, 1, 1.82].map((x, i) => ({
    position: [x, 0, 0],
    radius: 0.5,
    mass: i === 0 || i === 3 ? 0 : 1,
  }))
  const live = start(7, items)
  const rebuilt = start(9, items)
  live.world.advance(dt)
  rebuilt.world.advance(dt)
  assert.equal(live.stats[13], 0)
  assert.equal(live.stats[5], 1)
  assert.ok(live.bodies[1].position[0] - live.bodies[0].position[0] >= 1 - 1e-9)
  assert.deepEqual(live.pose, rebuilt.pose)
})

test('deep squeeze retains the early transfer and the late recheck without skipping the last projection', () => {
  const { world, stats, bodies: [, a, b] } = start(7, [
    { position: [0, -0.5, 0], mass: 0, halfSize: [6, 0.5, 1] },
    { position: [0, 0.23, 0], velocity: [0, 0.5, 0], radius: 0.5 },
    { position: [0, 1.36, 0], radius: 0.5 },
  ])
  world.advance(dt)
  assert.equal(stats[13], 1)
  assert.equal(stats[9], 0)
  assert.ok(a.position[1] > 0.48 && b.position[1] - a.position[1] > 0.99 && b.velocity[1] > 0)
})

test('resting boxes reuse an exact manifold and invalidate it after motion', () => {
  const items = [
    { position: [0, -0.5, 0], halfSize: [4, 0.5, 3], mass: 0 },
    { position: [0, 0.5, 0], halfSize: [0.5, 0.5, 0.5] },
  ]
  const a = start(7, items)
  const b = start(9, items)
  for (const arm of [a, b]) {
    arm.world.advance(dt)
    arm.world.advance(dt)
  }
  assert.equal(a.stats[11], 1)
  assert.ok(a.stats[4] > 1)
  assert.deepEqual(a.pose, b.pose)
  for (const arm of [a, b]) {
    arm.bodies[1].impulse(0, 6, 0)
    arm.world.advance(dt)
  }
  assert.equal(a.stats[11], 0)
  assert.equal(a.world.stats.contacts, 0)
  assert.deepEqual(a.pose, b.pose)
})

test('overfull manifolds fall back before applying impulses and do not exceed the fixed arena', () => {
  const items = Array.from({ length: 120 }, (_, i) => ({ position: [0, 0, i / 500], radius: 0.5, velocity: [0, 0, 1 - i / 60] }))
  const a = start(7, items)
  const b = start(0, items)
  b.k.setSequential(0)
  a.world.advance(dt)
  b.world.advance(dt)
  assert.equal(a.stats[1], 1)
  assert.equal(a.stats[9], 0)
  assert.deepEqual(a.world.stats, b.world.stats)
  assert.deepEqual(a.pose, b.pose)
  assert.equal(a.k.memory.buffer.byteLength, 4194304)
  assert.throws(() => a.k.memory.grow(1), RangeError)
})

test('ten thousand mixed bodies match full reindexing and velocity-only control with no fallback', () => {
  const plan = solverOptions(false)
  const job = compareRefit([original, incremental, incremental, incremental].map(m => new WebAssembly.Instance(m)), plan)
  let done = 0
  let result = job.next()
  while (!result.done) {
    assert.ok(result.value.done > done)
    done = result.value.done
    result = job.next()
  }
  assert.equal(result.value.done, 4 * plan.warm + 6 * plan.steps + 1)
  const text = result.value.line
  assert.match(text, /增量 20\/20 步 · 深挤压保护 0 · 容量回退 0 · 模式回退 0 · 混合 0/)
  assert.match(text, /末态检查通过/)
  assert.ok(Number(/每步跳过 ([\d.]+)/.exec(text)?.[1]) > 0)
  const cells = /更新格键 ([\d.]+) \/ ([\d.]+)/.exec(text)
  assert.ok(Number(cells[1]) > 0 && Number(cells[1]) < Number(cells[2]))
  const contact = /新版 \d+ 对 · 穿透 P99\/峰值 ([\d.]+) \/ ([\d.]+)/.exec(text)
  assert.ok(Number(contact[1]) < 0.01 && Number(contact[2]) < 0.05)
  assert.ok(Math.abs(Number(/相对差 ([-\d.]+)%/.exec(text)?.[1])) < 5)
})
