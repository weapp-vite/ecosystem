import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createWasmDenseWorld3D } from '@wevu/pixijs/physics-wasm'
import { fixedWorld } from '../benchmark/denseDiagnostic.ts'
import { driveFlow } from '../benchmark/denseForce.ts'
import { solverOptions } from '../benchmark/solverBreakdown.ts'
import { compareVoxels } from '../benchmark/voxelTrial.ts'

const baseline = new WebAssembly.Module(readFileSync(new URL('../benchmark/sequential.wasm', import.meta.url)))
const grid = new WebAssembly.Module(readFileSync(new URL('../benchmark/voxel.wasm', import.meta.url)))
const dt = 1 / 60

function create(items, module = grid, matrix = 1) {
  const vm = new WebAssembly.Instance(module)
  const k = vm.exports
  const world = createWasmDenseWorld3D(vm, { iterations: 4 })
  const bodies = items.map(item => world.add(item))
  const pose = world.instanceStream(0, 'pose')
  const stats = new Uint32Array(k.memory.buffer, k.sequentialStats(), module === grid ? 15 : 9)
  k.setSequential(1)
  k.setVoxelMatrix?.(matrix)
  return { world, bodies, stats, pose, k }
}

// 从刚体公开状态独立重算包围盒，既不复用网格坐标，也不依赖有序扫描的截断口径。
function checkCandidates(k, count, step) {
  const stats = new Uint32Array(k.memory.buffer, k.sequentialStats(), 15)
  driveFlow(step, (x, y, z) => assert.equal(k.profileIntegrate(dt, x, y, z, 1), 0), true)
  assert.equal(k.voxelStage(0), 0)
  const state = new Float64Array(k.memory.buffer, k.state(), count * 32)
  const extent = new Float64Array(count * 3)
  for (let i = 0; i < count; i++) {
    const p = i * 32
    for (let a = 0; a < 3; a++) {
      extent[i * 3 + a] = state[p + 15] || Math.abs(state[p + 19 + a]) * state[p + 12]
      + Math.abs(state[p + 22 + a]) * state[p + 13] + Math.abs(state[p + 25 + a]) * state[p + 14]
    }
  }
  const ids = new Uint16Array(k.memory.buffer, k.voxelPairs(), stats[12])
  const actual = new Set()
  let owner = -1
  for (const code of ids) {
    if (code & 0x8000) {
      owner = code & 0x7FFF
      continue
    }
    assert.ok(owner >= 0 && owner < count && code !== owner && code < count)
    const key = Math.min(owner, code) * count + Math.max(owner, code)
    assert.ok(!actual.has(key), `duplicate ${owner}/${code}`)
    actual.add(key)
  }
  let strict = 0
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      if (!(state[i * 32 + 16] || state[j * 32 + 16])) {
        continue
      }
      let gap = -Infinity
      for (let a = 0; a < 3; a++) {
        const d = Math.abs(state[i * 32 + a] - state[j * 32 + a])
        const span = (extent[i * 3 + a] + extent[j * 3 + a]) * (1 + 1e-12)
        gap = Math.max(gap, d - span)
        if (gap > 0.1997) {
          break
        }
      }
      if (gap <= 0.1997) {
        assert.ok(actual.has(i * count + j), `missing ${i}/${j}, gap ${gap}`)
      }
      if (gap <= 0) {
        strict++
      }
    }
  }
  assert.equal(k.voxelStage(1), 0)
  assert.equal(new Int32Array(k.memory.buffer, k.stats(), 2)[1], strict)
}

test('ten thousand driven bodies include every strict and padded AABB without duplicate neighbors', () => {
  const { exports: k } = new WebAssembly.Instance(grid)
  const scene = fixedWorld({ exports: k }, 10000)
  scene.march(60, Infinity)
  k.setSequential(1)
  checkCandidates(k, 10006, 60)
  assert.equal(k.memory.buffer.byteLength, 4194304)
  assert.throws(() => k.memory.grow(1), RangeError)
})

test('negative cells, near-parallel boxes, wide dynamics and distant bodies retain all boundary candidates', () => {
  const items = [
    { position: [-3.04, 0, 0], mass: 0, halfSize: [0.2, 4, 5] },
    { position: [-1.52, 0, 0], halfSize: [0.52, 0.4, 0.5], rotation: [0, 1e-11, 0] },
    { position: [-0.52, 0, 0], halfSize: [0.52, 0.4, 0.5] },
    { position: [-4, 0, 0], halfSize: [1.5, 1, 1] },
    { position: [2 ** 31, 0, 0], radius: 0.5 },
    { position: [2 ** 31 + 0.8, 0, 0], radius: 0.5 },
  ]
  const { k } = create(items)
  checkCandidates(k, items.length, 4)
  const original = create(items, grid, 0)
  const rotated = create(items)
  for (let i = 0; i < 4; i++) {
    original.world.advance(dt)
    rotated.world.advance(dt)
    assert.deepEqual(rotated.pose, original.pose)
    assert.equal(rotated.stats[10], 0)
  }
})

test('a discarded probe cannot feed a stale candidate list to a driven step', () => {
  const items = [
    { position: [-0.7, 0, 0], radius: 0.5, velocity: [15, 0, 0] },
    { position: [0.7, 0, 0], radius: 0.5, velocity: [-15, 0, 0] },
  ]
  const discarded = create(items)
  const direct = create(items)
  assert.equal(discarded.k.voxelStage(0), 0)
  assert.equal(discarded.k.voxelStage(3), -1)
  discarded.world.advance(dt)
  direct.world.advance(dt)
  assert.equal(discarded.world.stats.contacts, 1)
  assert.deepEqual(discarded.pose, direct.pose)
})

test('a late squeeze checks newly touching pairs and a large correction invalidates the buffered list', () => {
  for (const x of [-1.08, -1.04]) {
    const a = create([x, 0, 1, 1.82].map((p, i) => ({ position: [p, 0, 0], radius: 0.5, mass: i === 0 || i === 3 ? 0 : 1 })))
    a.world.advance(dt)
    assert.ok(a.stats[9] > 1)
    assert.equal(a.stats[5], 1)
    assert.ok(a.bodies[1].position[0] - a.bodies[0].position[0] > 0.95)
  }
})

for (const [name, items] of [
  ['oversize domain', [{ position: [0, 0, 0], radius: 0.5 }, { position: [0.9, 0, 0], radius: 0.5 }, { position: [1e7, 1e7, 1e7], radius: 0.5 }]],
  ['exception list', [...Array.from({ length: 130 }, (_, i) => ({ position: [0, i * 3, 0], mass: 0, radius: 1 })), { position: [1.3, 0, 0], radius: 0.5 }]],
  ['pair stream', Array.from({ length: 410 }, (_, i) => ({ position: [0, 0, i / 2000], radius: 0.5 }))],
]) {
  test(`${name} falls back without applying a partial candidate stream`, () => {
    const a = create(items)
    const b = create(items, baseline)
    a.world.advance(dt)
    b.world.advance(dt)
    assert.ok(a.stats[10] > 0)
    assert.deepEqual(a.pose, b.pose)
    assert.deepEqual(a.world.stats, b.world.stats)
  })
}

test('driven voxel and scalar SAT stay bit-identical across independent diagnostic snapshots', () => {
  const job = compareVoxels([baseline, grid, grid].map(m => new WebAssembly.Instance(m)), solverOptions(false))
  let result = job.next()
  let progress = 0
  while (!result.done) {
    assert.ok(result.value.done > progress)
    progress = result.value.done
    result = job.next()
  }
  assert.equal(result.value.done, 265)
  const text = result.value.line
  assert.match(text, /网格 SI 20\/20 步 · 网格回退 0 · SI 回退 0/)
  assert.match(text, /下限诊断 × 4 步 · 无补检/)
  assert.ok(Number(/矩阵检测 ([\d.]+)/.exec(text)?.[1]) > 0)
  assert.ok(Number(/复用 ([\d.]+)/.exec(text)?.[1]) > 0)
  const depth = /网格 \d+ 对 · 穿透 P99\/峰值 ([\d.]+) \/ ([\d.]+)/.exec(text)
  assert.ok(Number(depth[1]) < 0.01 && Number(depth[2]) < 0.05)
  assert.ok(Math.abs(Number(/相对差 ([-\d.]+)%/.exec(text)?.[1])) < 5)
})
