import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createWasmDenseWorld3D } from '@wevu/pixijs/physics-wasm'
import { denseScene } from '../../../packages-runtime/wevu-pixijs/scripts/dense3D.mjs'
import { fixedWorld } from '../benchmark/denseDiagnostic.ts'
import { compareWorlds, solveComparison, solverBreakdown, solverOptions } from '../benchmark/solverBreakdown.ts'

const modules = [new URL(import.meta.resolve('@wevu/pixijs/dense3d-large.wasm')), new URL('../benchmark/ordered.wasm', import.meta.url), new URL('../benchmark/probe.wasm', import.meta.url)].map(path => new WebAssembly.Module(readFileSync(path)))
const instances = () => modules.map(kernel => new WebAssembly.Instance(kernel))

test('every sampled step agrees with both kernels and seven replay modes; progress reaches the end only after all comparisons', () => {
  const options = solverOptions(true)
  const trial = solveComparison(instances(), options)
  let previous = 0
  for (;;) {
    const { value, done } = trial.next()
    assert.ok(value.done > previous)
    previous = value.done
    if (done) {
      assert.equal(value.done, options.warm * 3 + options.steps * 2 + options.probes * 7 + 1)
      assert.match(value.line, /第 7–10 步/)
      assert.equal(value.line.match(/整轮 /g).length, 4)
      assert.doesNotMatch(value.line, /NaN|Infinity/)
      break
    }
  }
})

test('rejects a changed low mantissa bit even with an identical f32 render stream', () => {
  const [a, b] = instances().map(instance => fixedWorld(instance, 500))
  a.march(4, Infinity)
  b.march(4, Infinity)
  b.stateWords[6 * 64] ^= 1
  assert.deepEqual(a.poseWords, b.poseWords)
  assert.throws(() => compareWorlds(a, b), /刚体/)
})

test('the four sweeps retain traversal and response counts, and detect a changed later traversal', () => {
  const [, , probe] = instances().map(instance => fixedWorld(instance, 10000))
  probe.march(6, Infinity)
  const frozen = probe.save()
  const rows = Array.from({ length: 7 }, (_, i) => probe.profile(frozen, i, true))
  assert.equal(rows[0].rounds.length, 4)
  for (const { counts } of rows[0].rounds) {
    const [axis, pairs, boxes, manifolds, contacts, rescans, words, visits, candidates, points, positive, changed] = counts
    assert.ok(axis <= 2 && visits >= candidates && candidates >= pairs && pairs > boxes && boxes >= manifolds)
    assert.ok(contacts >= manifolds && contacts >= changed && contacts >= positive && points >= contacts && words >= rescans && words > 0)
  }
  assert.ok(rows[0].rounds.some(r => r.counts[5] > 0))
  rows[5].passes[2] += '/1'
  assert.throws(() => solverBreakdown([rows]), /物理输出不一致/)
})

test('subtracts sorting only once and accounts for response copies, including signed differences', () => {
  const rows = [21, 22, 45, 41, 29, 41, 61].map(ms => ({
    stamp: '345/125/9987',
    passes: ['same'],
    repeat: 4,
    rounds: [{ ms, sort: 1, index: 3, counts: [2, 345, 14, 8, 125, 2, 400, 700, 355, 161, 98, 119] }],
  }))
  const result = solverBreakdown([rows])
  assert.match(result, /主轴排序 1.00 · 建格 2.00 · 扫描等余项 6.00 · 盒 SAT 6.00 · 盒流形 -1.00 · 球相关 2.00 · 冲量与位置修正 5.00/)
  assert.match(result, /负差分 1 项/)
  assert.doesNotMatch(result, /R2 ×/)
})

test('ordered scratch preserves contact trace and ranks after re-enabling and switching the major axis', () => {
  const scenes = instances().slice(0, 2).map((instance) => {
    const { world, bodies } = denseScene(500, options => createWasmDenseWorld3D(instance, options))
    const pose = world.instanceStream(6, 'pose')
    return { world, bodies, pose, state: new Uint32Array(pose.buffer, instance.exports.state(), world.size * 64) }
  })
  for (let step = 0; step < 12; step++) {
    const tracing = step % 3 === 1
    for (const scene of scenes) {
      scene.points = scene.world.contactPoints(tracing)
      if (step === 3 || step === 6 || step === 9) {
        scene.bodies[23].position.set([0, 1, 2].map(k => k === step / 3 - 1 ? 22 : 1))
      }
      scene.world.advance(1 / 60)
    }
    const [a, b] = scenes
    assert.deepEqual(a.state, b.state)
    assert.deepEqual(a.world.stats, b.world.stats)
    assert.deepEqual(a.pose, b.pose)
    if (tracing) {
      assert.ok(a.points[0] > 0)
      assert.deepEqual(a.points.slice(0, 1 + 8 * a.points[0]), b.points.slice(0, 1 + 8 * b.points[0]))
    }
  }
})
