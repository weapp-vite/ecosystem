import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createWasmDenseWorld3D } from '@wevu/pixijs/physics-wasm'
import * as plain from '../benchmark/execution/plain.mjs'
import { compareExecution } from '../benchmark/executionTrial.ts'
import { solverOptions } from '../benchmark/solverBreakdown.ts'

function load(name) {
  const bytes = readFileSync(new URL(`../benchmark/execution/${name}.wasm`, import.meta.url))
  const module = new WebAssembly.Module(bytes)
  assert.deepEqual(WebAssembly.Module.imports(module), [])
  return new WebAssembly.Instance(module)
}

function modules() {
  return {
    baseline: async () => load('seq'),
    matrix: load('matrix'),
    outline: load('outline'),
    o3: load('o3'),
    os: load('os'),
    js: { exports: plain },
    single: load('single'),
  }
}

test('single precision preserves packed manifold ids above the 24-bit exact integer range', () => {
  const vm = load('single')
  assert.throws(() => createWasmDenseWorld3D(vm), RangeError)
  const k = vm.exports
  const n = 10006
  const state = new Float32Array(k.memory.buffer, k.state(), n * 32)
  for (let i = 0; i < n; i++) {
    const p = i * 32
    state[p] = 3 * i
    state[p + 15] = 0.5
    state[p + 16] = 1
    state[p + 17] = 1
  }
  // 末端两球碰撞；另一个高编号球的约束头部位模式可能落在 f32 非数区。
  for (const i of [8160, n - 2]) {
    state[32 * (i + 1)] = state[32 * i] + 1
    state[32 * i + 3] = 1
  }
  assert.equal(k.init(n), 0)
  k.poses(0)
  k.setSequential(1)
  assert.equal(k.step(1 / 60, 4), 0)
  const stats = new Uint32Array(k.memory.buffer, k.sequentialStats(), 9)
  assert.deepEqual([...stats.slice(0, 5)], [1, 0, 0, 2, 2])
  for (const i of [8160, n - 2]) {
    assert.ok(Math.abs(state[32 * i + 3]) < 1e-5)
    assert.ok(Math.abs(state[32 * (i + 1) + 3] - 1) < 1e-5)
    assert.equal(state[32 * (i - 1) + 3], 0)
  }
  assert.equal(k.memory.buffer.byteLength, 4194304)
  assert.throws(() => k.memory.grow(1), RangeError)
})

test('the same six loads reach SI in all lanes, compare full state and report precision separately', async () => {
  const plan = solverOptions(true)
  const job = compareExecution(modules(), plan, '')
  let done = 0
  let it = await job.next()
  while (!it.done) {
    assert.ok(it.value.done > done)
    done = it.value.done
    it = await job.next()
  }
  const text = it.value.line
  assert.equal(it.value.done, 6 * 7 * (plan.warm + plan.steps) + 1)
  assert.deepEqual([...text.matchAll(/^(\d+) 体 · f64 摘要/gm)].map(m => Number(m[1])), [500, 1000, 2000, 3000, 5000, 10000])
  assert.equal((text.match(/SI 4\/4/g) || []).length, 42)
  assert.equal((text.match(/F32 对 F64 动能/g) || []).length, 6)
  assert.doesNotMatch(text, /NaN|Infinity/)
  assert.ok([...text.matchAll(/末态 ([\d.]+) · 最大 ([\d.]+)/g)].some(m => Number(m[2]) > 0))
})

test('a component cannot silently compete against its own linear memory', async () => {
  const args = modules()
  args.os = args.o3
  await assert.rejects(compareExecution(args, solverOptions(true), '').next(), /同一份内存/)
})
