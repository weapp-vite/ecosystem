import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fixedWorld } from '../benchmark/denseDiagnostic.ts'
import { compareLocality } from '../benchmark/localTrial.ts'
import { compareWorlds, solverOptions } from '../benchmark/solverBreakdown.ts'

function load(name) {
  const bytes = readFileSync(new URL(`../benchmark/${name}.wasm`, import.meta.url))
  const module = new WebAssembly.Module(bytes)
  assert.deepEqual(WebAssembly.Module.imports(module), [])
  const instance = new WebAssembly.Instance(module)
  assert.equal(instance.exports.memory.buffer.byteLength, 4194304)
  return instance
}

test('a split round cannot silently switch algorithms or iteration counts after collection', () => {
  const vm = load('timed')
  const world = fixedWorld(vm, 1000)
  const { setSequential, profileIntegrate, siPhase, profilePack } = vm.exports
  world.march(3, Infinity)
  setSequential(1)
  const source = world.save()
  function solve(interrupted) {
    world.restore(source)
    assert.equal(profileIntegrate(1 / 60, 0, 0, 0, 1), 0)
    assert.equal(siPhase(0, 7, 4), 0)
    if (interrupted) {
      assert.equal(siPhase(2, 7, 4), -1)
      assert.equal(siPhase(1, 3, 4), -1)
      assert.equal(siPhase(1, 7, 2), -1)
    }
    for (let i = 1; i < 6; i++) {
      assert.equal(siPhase(i, 7, 4), 0)
    }
    profilePack()
    return world.stateWords.slice()
  }
  assert.deepEqual(solve(true), solve(false))
})

test('replaying the same mixed contacts in reverse switch order never reuses stale cells or a separating plane', () => {
  const vm = load('timed')
  const original = load('sequential')
  const a = fixedWorld(original, 10000)
  const b = fixedWorld(vm, 10000)
  const pose = new Float32Array(70000)
  const stats = new Uint32Array(vm.exports.memory.buffer, vm.exports.sequentialStats(), 13)
  a.march(6, Infinity)
  b.march(6, Infinity)
  original.exports.setSequential(1)
  vm.exports.setSequential(1)
  let frozen
  for (let step = 0; step < 4; step++) {
    frozen = b.save(frozen)
    const sample = a.sample(false, pose)
    for (let mask = 7; mask >= 0; mask--) {
      b.restore(frozen)
      const current = b.measureSequential(mask)
      assert.equal(current.contacts, sample.contacts)
      assert.equal(current.candidates, sample.candidates)
      compareWorlds(a, b)
      assert.equal(stats[0], 1)
      assert.ok(stats[5] > 0)
      assert.equal(stats[9] > 0, Boolean(mask & 1))
      assert.equal(stats[11] > 0, Boolean(mask & 2))
      assert.ok(stats[10] >= stats[11])
      assert.equal(stats[12] > 0, Boolean(mask & 4))
    }
  }
})

test('continuous tuned SI agrees with the old trajectory, preserves new contacts and passes exact terminal audit', () => {
  const plan = solverOptions(false)
  const job = compareLocality(['sequential', 'tuned', 'timed'].map(load), plan)
  let done = 0
  let result = job.next()
  while (!result.done) {
    assert.ok(result.value.done > done)
    done = result.value.done
    result = job.next()
  }
  assert.equal(result.value.done, plan.warm * 3 + plan.steps * 3 + plan.probes * 4 + 1)
  assert.match(result.value.line, /SI 20\/20 步 · 容量回退 0 · 补检混合 0/)
  assert.match(result.value.line, /末态检查通过/)
  assert.match(result.value.line, /冻结诊断 × 4 步/)
  assert.ok(Number(/每步补检 ([\d.]+)/.exec(result.value.line)?.[1]) > 0)
  assert.ok(Math.abs(Number(/相对差 ([-\d.]+)%/.exec(result.value.line)?.[1])) < 5)
  assert.doesNotMatch(result.value.line, /Infinity|NaN/)
})
