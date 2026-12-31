import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import process from 'node:process'
import { createWasmDenseWorld3D } from '@wevu/pixijs/physics-wasm'
import { denseScene } from './dense3D.mjs'

const [, , baseline, candidate = new URL('../native/assets/dense3d-large.wasm', import.meta.url)] = process.argv
assert.ok(baseline, 'Usage: node scripts/benchDenseStep.mjs before.wasm [after.wasm]')
const count = 10000
const warmup = 8
const samples = 40
const rounds = 4

// 仅计执行 WASM 的当前线程，避免把后台编译线程或其他任务的抢占算作求解开销。
function cpuUs() {
  const { user, system } = process.threadCpuUsage()
  return user + system
}

function scene(path) {
  const instance = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(path)))
  const kernel = instance.exports
  const { world } = denseScene(count, options => createWasmDenseWorld3D(instance, options))
  const pose = world.instanceStream(6, 'pose')
  assert.equal(world.size, count + 6)
  const { buffer } = kernel.memory
  assert.equal(buffer.byteLength, 4 * 1024 * 1024)
  assert.throws(() => kernel.memory.grow(1), RangeError)
  const bodies = new Uint8Array(buffer, kernel.state(), world.size * 32 * Float64Array.BYTES_PER_ELEMENT)
  const stats = new Int32Array(buffer, kernel.stats(), 2)
  const hits = world.contactCounts(true)
  const points = world.contactPoints(true)
  const diagnostic = typeof kernel.probeRound === 'function'
  const times = { stepWall: [], solveWall: [], stepCpu: [], solveCpu: [] }
  if (diagnostic) {
    for (let i = 1; i <= rounds; i++) {
      times[`round${i}Wall`] = []
    }
  }
  function advance(step, x, y, z) {
    // 预热时打开接触流核验顺序，正式采样与正常展示路径一样关闭调试记录。
    if (step === warmup) {
      world.contactCounts(false)
      world.contactPoints(false)
    }
    let status = 0
    const startCpu = cpuUs()
    const start = performance.now()
    const integrated = kernel.profileIntegrate(1 / 60, x, y, z, 1)
    const beginCpu = cpuUs()
    const begin = performance.now()
    if (diagnostic) {
      for (let i = 1; i <= rounds; i++) {
        const previous = performance.now()
        const changed = kernel.probeRound(0, Number(i === 1))
        const end = performance.now()
        assert.equal(changed, 1)
        if (step >= warmup) {
          times[`round${i}Wall`].push((end - previous) * 1000)
        }
      }
    }
    else {
      status = kernel.profileSolve(rounds)
    }
    const solved = performance.now()
    const solvedCpu = cpuUs()
    kernel.profilePack()
    const finish = performance.now()
    const finishCpu = cpuUs()
    assert.equal(integrated, 0)
    assert.equal(status, 0)
    assert.ok(stats[0] > 0 && stats[1] >= stats[0])
    if (step >= warmup) {
      times.stepWall.push((finish - start) * 1000)
      times.solveWall.push((solved - begin) * 1000)
      times.stepCpu.push(finishCpu - startCpu)
      times.solveCpu.push(solvedCpu - beginCpu)
    }
  }
  const bytes = view => new Uint8Array(buffer, view.byteOffset, view.byteLength)
  return { advance, bodies, stats, pose: bytes(pose), hits, points, pointBytes: bytes(points), diagnostic, times }
}

const before = scene(baseline)
const after = scene(candidate)
assert.equal(before.diagnostic, after.diagnostic, 'Compare two releases or two diagnostic builds')
let contacts = 0
let candidates = 0
for (let step = 0; step < samples + warmup; step++) {
  // 与对流场景相同的每步外力，交替执行顺序，状态核验不计入用时。
  const phase = step / 60
  const x = 12 * Math.cos(phase * 4)
  const y = 12 * Math.sin(phase * 4)
  const z = 9 * Math.cos(phase * 3)
  const first = step % 2 ? after : before
  const second = step % 2 ? before : after
  first.advance(step, x, y, z)
  second.advance(step, x, y, z)
  for (const key of ['stats', 'bodies', 'pose']) {
    assert.deepEqual(after[key], before[key], `Step ${step + 1}: ${key}`)
  }
  if (step < warmup) {
    assert.ok(before.points[0] > 0)
    assert.deepEqual(after.hits, before.hits, `Step ${step + 1}: contact counts`)
    assert.deepEqual(after.pointBytes, before.pointBytes, `Step ${step + 1}: contact order and manifolds`)
  }
  else {
    contacts += before.stats[0]
    candidates += before.stats[1]
  }
}

function range(values) {
  values.sort((a, b) => a - b)
  const at = p => values[Math.ceil(p * values.length) - 1]
  return [at(0.5), at(0.95)].map(n => Number(n.toFixed(2)))
}
console.log({ node: process.version, diagnostic: before.diagnostic, count, warmup, samples, rounds, contacts, candidates })
console.log('p50 / p95')
for (const [stage, times] of Object.entries(before.times)) {
  const updated = after.times[stage]
  const savings = times.map((n, i) => (1 - updated[i] / n) * 100)
  console.log(stage, { beforeUs: range(times), afterUs: range(updated), pairedP50SavedPercent: range(savings)[0] })
}
