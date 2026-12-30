import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixedWorld, phaseCosts } from '../benchmark/denseDiagnostic.ts'

// 恢复整块线性内存仅限同一实例。对照两种构建时从相同种子推进，不能假设布局相同。
const ordinary = new WebAssembly.Module(readFileSync(new URL(import.meta.resolve('@wevu/pixijs/dense3d-large.wasm'))))
const probe = new WebAssembly.Module(readFileSync(new URL('../benchmark/probe.wasm', import.meta.url)))
assert.equal(WebAssembly.Module.exports(ordinary).some(e => e.name === 'probeRound'), false)
const baseline = fixedWorld(new WebAssembly.Instance(ordinary), 10000)
const instrumented = fixedWorld(new WebAssembly.Instance(probe), 10000)
baseline.march(8, Infinity)
instrumented.march(8, Infinity)
const expected = baseline.measure(baseline.save(), false)
const source = instrumented.save()
const rows = Array.from({ length: 7 }, (_, mode) => instrumented.profile(source, mode))
for (const row of rows) {
  assert.equal(row.stamp, expected.stamp, 'probe changed the actual contact or pose stream')
  assert.deepEqual(row.passes, rows[0].passes)
}
const counts = rows[0].passes.map(pass => pass.split('/').map(Number))
assert.equal(counts.length, 4)
assert.ok(counts.every(([, pairs, boxes, manifolds, contacts]) => pairs > boxes && boxes > manifolds && manifolds > 0 && contacts > manifolds))
assert.ok(counts.some(([, , , , , rescans]) => rescans > 0))
assert.ok(phaseCosts(rows).every(Number.isFinite))
