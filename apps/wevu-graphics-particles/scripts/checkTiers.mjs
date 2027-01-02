import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createWasmDenseWorld3D } from '@wevu/pixijs/physics-wasm'
import { poseCheck } from '../benchmark/denseArchive.ts'
import { audit, kineticState } from '../benchmark/impulseTrial.ts'
import { prepareTiers } from '../benchmark/tierScene.ts'
import { tierStats } from '../benchmark/tierStats.ts'

const baseline = new WebAssembly.Module(readFileSync(new URL('../benchmark/sequential.wasm', import.meta.url)))
const tiered = new WebAssembly.Module(readFileSync(new URL('../benchmark/tiered.wasm', import.meta.url)))
const dt = 1 / 60
function scene(items) {
  const vm = new WebAssembly.Instance(tiered)
  const k = vm.exports
  const world = createWasmDenseWorld3D(vm, { iterations: 4 })
  const bodies = items.map(item => world.add({ radius: 0.5, restitution: 1, ...item }))
  world.instanceStream(0, 'pose')
  k.setSequential(1)
  const levels = new Uint8Array(k.memory.buffer, k.tierLevels(), items.length)
  const counts = new Uint32Array(k.memory.buffer, k.tierStats(), 11)
  return { k, world, bodies, levels, counts, step: () => world.advance(dt) }
}

test('tiers keep fixed dt, stagger due bodies, sleep then promote on a new focus without catch-up', () => {
  const { k, bodies, counts, step, levels } = scene([50, 60, 90].map(z => ({ position: [0, 0, z], velocity: [1, 0, 0] })))
  let updates = 0
  for (let i = 0; i < 32; i++) {
    step()
    updates += counts[6]
  }
  assert.ok(Math.abs(bodies[0].position[0] - dt * 32) < 1e-12)
  assert.ok(Math.abs(bodies[1].position[0] - dt * 4) < 1e-12)
  assert.equal(updates, 1)
  for (let i = 0; i < 255; i++) {
    step()
  }
  assert.equal(levels[2], 3)
  const rest = bodies[2].position[0]
  step()
  assert.equal(bodies[2].position[0], rest)
  k.setTierFocus(90)
  bodies[2].impulse(1, 0, 0)
  step()
  assert.equal(levels[2], 0)
  assert.ok(Math.abs(bodies[2].position[0] - rest - dt) < 1e-12)
})

test('the driven depth band does not drain into the slow tier and the free scene still conserves velocity', () => {
  const item = { position: [0, 0, 50], velocity: [0, 0, 2] }
  const driven = scene([item])
  const free = scene([item])
  driven.world.setCounterflow(0.25, 0, 0)
  for (let step = 0; step < 210; step++) {
    driven.step()
    free.step()
  }
  assert.ok(Math.abs(driven.bodies[0].position[2] - 50) < 0.5)
  assert.equal(driven.levels[0], 0)
  assert.equal(free.bodies[0].velocity[2], 2)
  assert.equal(free.levels[0], 1)
})

test('contact islands share promotion, cooldown and sleep, without propagating through static supports', () => {
  const { k, levels, step, counts } = scene([
    { position: [0, 0, 15] },
    { position: [1, 0, 15] },
    { position: [2, 0, 15] },
    { position: [3, 0, 15], mass: 0 },
    { position: [4, 0, 15] },
  ])
  k.setTierFocus(15)
  step()
  k.setTierFocus(70)
  for (let n = 0; n < 160; n++) {
    step()
    assert.equal(levels[0], levels[2])
  }
  assert.equal(levels[0], 3)
  assert.equal(k.wakeTier(3), -1)
  assert.equal(k.wakeTier(1), 0)
  step()
  assert.deepEqual([...levels], [0, 0, 0, 2, 3])
  assert.equal(counts[4], 3)
  assert.equal(counts[9], 1)
  for (let n = 0; n < 30; n++) {
    step()
  }
  assert.equal(levels[0], 2)
  assert.equal(levels[2], 2)
})

test('impact across a cell boundary wakes the sleeping chain and transmits impulse on the impact step', () => {
  const { k, bodies, counts, levels, step } = scene([-1.01, 0, 1].map(x => ({ position: [x, 0, 0] })))
  for (let i = 0; i < 165; i++) {
    step()
  }
  assert.deepEqual([...levels], [3, 3, 3])
  k.wakeTier(0)
  bodies[0].impulse(1, 0, 0)
  step()
  assert.deepEqual([...levels], [0, 0, 0])
  assert.equal(counts[8], 2)
  assert.equal(counts[7], 3)
  assert.equal(counts[4], 1)
  assert.ok(bodies[2].velocity[0] > 0.99)
})

test('a cold body moved across a cell boundary during the final recheck wakes the next neighbor immediately', () => {
  const { k, step, bodies, counts } = scene([-0.085, 1.263, 2.691, 4.051, -1.253].map((x, i) => ({
    position: [x, 0, 0],
    radius: 0.674,
    mass: i === 4 ? 0 : 1,
  })))
  k.wakeTier(0)
  k.wakeTier(1)
  step()
  assert.equal(counts[8], 2)
  assert.ok(bodies[3].position[0] > 4.06)
  assert.ok(bodies[3].position[0] - bodies[2].position[0] >= 1.348 - 1e-9)
})

test('fast bodies stay full rate and a cold large body participates in a dynamic collision', () => {
  const { levels, bodies, step } = scene([
    { position: [-0.05, 0, 2], velocity: [9, 0, 0] },
    { position: [1.55, 0, 2], radius: 1 },
  ])
  step()
  assert.equal(levels[0], 0)
  assert.equal(levels[1], 0)
  assert.ok(bodies[1].velocity[0] > 8.9)
})

function prepare(vm) {
  const job = prepareTiers(new WebAssembly.Instance(baseline), vm)
  let result = job.next()
  while (!result.done) {
    result = job.next()
  }
  return result.value
}

test('both modes start on the same ten thousand poses; full SI reproduces P20-3 while LOD responds to inputs', () => {
  const vm = new WebAssembly.Instance(tiered)
  const full = prepare()
  const lod = prepare(vm)
  assert.deepEqual(full.pose, lod.pose)
  assert.deepEqual(full.state, lod.state)
  assert.equal(lod.pose.length, 70000)
  let row
  for (let i = 0; i < 20; i++) {
    assert.equal(full.advance([]).levels[4], 10000)
    row = lod.advance([])
    assert.equal(row.fallback, 0)
    assert.equal(row.levels[7], row.levels[4] + row.levels[5] + row.levels[6] + row.levels[8])
  }
  assert.equal(poseCheck(full.pose), 3082894871)
  assert.ok(row.levels[4] > 500 && row.levels[4] < 3000)
  assert.ok(row.levels[7] < 5000)
  const far = lod.levels.findIndex(v => v === 2)
  assert.ok(far >= 0)
  const pushed = lod.advance([{ kind: 'push', id: far }])
  assert.equal(pushed.selected, far)
  assert.equal(lod.levels[far], 0)
  const other = lod.levels.findIndex(v => v === 2)
  const z = lod.pose[other * 7 + 2]
  const touched = lod.advance([{ kind: 'focus', id: other }])
  assert.ok(Math.abs(touched.focus - z) < 0.0001)
  assert.equal(lod.levels[other], 0)
  assert.equal(touched.input, 2)
  const depth = audit(vm.exports)
  assert.ok(depth.p99 < 0.01 && depth.peak < 0.05, depth.text)
  assert.ok(kineticState(lod.state, 10000, 22) > 0)
  assert.equal(vm.exports.memory.buffer.byteLength, 4194304)
  assert.throws(() => vm.exports.memory.grow(1), RangeError)
})

test('intermediate GPU submissions and collision wake-ups never inflate measured integration Hz', () => {
  const metrics = tierStats(100, false)
  const levels = [1000, 2000, 6000, 1000, 1000, 250, 200, 1500, 50, 700, 1]
  for (let i = 1; i <= 8; i++) {
    metrics.receive({ tick: i, levels, input: 0, focus: 50, cost: 10, contacts: 80, fallback: 0 }, 100 + i * 125)
    metrics.draw(100 + i * 125 - 50, 0.5, false)
    metrics.draw(100 + i * 125, 1, true)
  }
  const value = metrics.read(1100)
  assert.equal(value.fps, '16.00')
  assert.equal(value.rate, '8.00')
  assert.match(value.details, /近 8.00 \/ 中 1.00 \/ 远 0.27/)
  const delayed = metrics.read(2100, true)
  assert.equal(delayed.rate, '4.00')
  assert.match(delayed.details, /近 4.00 \/ 中 0.50 \/ 远 0.13/)
  assert.match(delayed.report, /碰撞唤醒 400/)
  assert.match(delayed.report, /中间插值 8/)
})

test('holding a completed pose is a repeat; reaching its endpoint and blending are not', () => {
  const metrics = tierStats(0, true)
  const levels = [10000, 0, 0, 0, 10000, 0, 0, 10000, 0, 0, 0]
  metrics.receive({ tick: 1, levels, input: 0, focus: 50, cost: 10, contacts: 80, fallback: 0 }, 20)
  metrics.draw(20, 0.25, true)
  metrics.draw(40, 1, false)
  metrics.draw(60, 1, false)
  assert.match(metrics.read(60, true).report, /提交 3 帧 · 中间插值 1 · 重复 1 · 上传 1 · 快照 1/)
})
