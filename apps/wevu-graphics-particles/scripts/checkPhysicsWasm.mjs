import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { brotliDecompressSync } from 'node:zlib'
import { createWasmRigidWorld2D } from '@wevu/pixijs/physics-wasm'
import { createStage } from '../wasm-lab/kernel/endurance.ts'
import { verifyScenarios } from '../wasm-lab/kernel/scenarios.ts'
import { checkNative, createReference, dt, mechanicalEnergy } from '../wasm-lab/kernel/scene.ts'

const root = 'dist/wasm-lab'
const app = JSON.parse(readFileSync(`${root}/app.json`, 'utf8'))
assert.ok((app.subPackages ?? app.subpackages).some(sub => sub.independent && sub.root === 'kernel' && sub.pages.includes('run')))
const files = readdirSync(root, { recursive: true }).map(file => file.replaceAll('\\', '/'))
const assets = files.filter(file => /\.wasm(?:\.br)?$/.test(file))
assert.equal(assets.length, 2, assets.join(', '))
const js = files.filter(file => file.startsWith('kernel/') && file.endsWith('.js')).map(file => readFileSync(`${root}/${file}`, 'utf8')).join('\n')
const production = readFileSync(new URL(import.meta.resolve('@wevu/pixijs/physics.wasm')))
const packaged = assets.find(file => file.startsWith('kernel/') && file.endsWith('.wasm') && readFileSync(`${root}/${file}`).equals(production))
assert.ok(packaged && js.includes(`/${packaged}`), 'Production WASM must load from the independent package')
assert.deepEqual(brotliDecompressSync(readFileSync(`${root}/kernel/generated/physics.wasm.br`)), production)
assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(production)), [])
assert.ok(readFileSync(`${root}/kernel/generated/physics.wasm.br`).length <= 16 * 1024)
const module = new WebAssembly.Module(production)
const load = () => WebAssembly.instantiate(module)
await verifyScenarios(load, console.log)
const classic = await createWasmRigidWorld2D({ load, gravityY: 90, fallback: false })
const sequential = await createWasmRigidWorld2D({ load, gravityY: 90, solver: 'sequential', fallback: false })
checkNative(classic)
assert.ok(sequential.memoryBytes <= 2 * 1024 * 1024)
const driftScene = createReference(3000, sequential)
const startEnergy = mechanicalEnergy(driftScene.bodies)
for (let i = 0; i < 480; i++) {
  sequential.advance(dt)
  assert.equal(sequential.sequentialSteps, 1)
}
const drift = mechanicalEnergy(driftScene.bodies) / startEnergy - 1
assert.ok(Math.abs(drift) < 0.001, `3000 体 480 步能量偏差 ${drift}`)
sequential.clear()
// 跑两段缩时窗口，确认上一段的长帧丢时不影响下一段，且世界没有重建。
let time = 0
const stage = createStage(sequential, { name: '窗口验证', count: 100, duration: 100, windows: 2 }, () => time)
const first = stage.bodies[0]
stage.tick()
for (let i = 1; i <= 100; i++) {
  time += 20
  stage.tick()
}
time += 100
const stalled = stage.tick()
assert.equal(stalled.droppedMs, 50)
assert.equal(stalled.steps, 3)
assert.equal(stalled.hz, 30)
assert.equal(stalled.slow, 100)
const x = first.x
let recovered
for (let i = 0; i < 5; i++) {
  time += 20
  recovered = stage.tick()
}
assert.equal(recovered.droppedMs, 0)
assert.equal(recovered.p99, 20)
assert.equal(recovered.hz, 60)
assert.equal(recovered.si, 6)
assert.notEqual(first.x, x)
sequential.clear()

// 相同输入交错执行，比较批次中位数，不把 CI 主机绝对耗时当成真机目标。
for (const count of [1500, 2000, 3000, 5000]) {
  const runs = [classic, sequential].map((world) => {
    const { bodies } = createReference(count, world)
    return { world, bodies, energy: mechanicalEnergy(bodies), samples: [] }
  })
  for (let block = 0; block < 10; block++) {
    for (let j = 0; j < 2; j++) {
      const run = runs[(block + j) % 2]
      let elapsed = 0
      for (let step = 0; step < 10; step++) {
        const start = performance.now()
        run.world.advance(dt)
        elapsed += performance.now() - start
        assert.equal(run.world.stats.steps, 1)
        assert.equal(run.world.sequentialSteps, Number(run.world === sequential))
        assert.ok(Math.abs(mechanicalEnergy(run.bodies) / run.energy - 1) < 0.02, `${count} 体能量偏差超过 2%`)
      }
      if (block >= 3) {
        run.samples.push(elapsed / 10)
      }
    }
  }
  const [base, si] = runs.map(run => run.samples.sort((a, b) => a - b)[3])
  console.log(`${count} 体：常规 ${base.toFixed(3)}，SI ${si.toFixed(3)} ms/步`)
  if (count === 2000 || count === 3000) {
    assert.ok(si < base * 0.95, `${count} 体 SI 未达到 5% 的相对收益`)
  }
  classic.clear()
  sequential.clear()
}
