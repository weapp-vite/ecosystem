import { createWasmDenseWorld3D } from '@wevu/pixijs/physics-wasm'
import { denseScene } from '../../../packages-runtime/wevu-pixijs/scripts/dense3D.mjs'
import { poseCheck } from './denseArchive.ts'
import { driveFlow } from './denseForce.ts'

export const loads = [500, 1000, 2000, 3000, 5000, 10000]
const timer = typeof globalThis === 'undefined' ? undefined : globalThis.performance
const now = typeof timer?.now === 'function' ? timer.now.bind(timer) : Date.now
export interface Frozen { memory: Uint8Array, step: number }
export interface Reading { ms: number, solve: number, stamp: string }
export interface Phases { total: number, index: number, passes: string[], repeat: number, stamp: string }

interface Probe {
  profileIntegrate: (dt: number, x: number, y: number, z: number, reset: number) => number
  profilePack: () => void
  probeStats: () => number
  probeRepeats: () => number
  probeRound: (stage: number, first: number) => number
  stats: () => number
}

export function verifyStamp(actual: string, expected: string) {
  if (actual !== expected) {
    throw new Error(`物理输出不一致：${actual} ≠ ${expected}`)
  }
}

/** 保留整块线性内存（含排序和格键），时钟每次恰好走一步，唯一额外状态是施力相位。 */
export function fixedWorld(instance: { exports: unknown }, count: number) {
  const { world: scene } = denseScene(count, options => createWasmDenseWorld3D(instance, options))
  if (!('instanceStream' in scene)) {
    throw new Error('诊断需要大容量 WASM')
  }
  const world = scene
  const pose = world.instanceStream(6, 'pose')!
  const bytes = new Uint8Array(pose.buffer)
  const timing = { integrate: 0, solve: 0, pack: 0 }
  let step = 0
  let scratch: Uint8Array | undefined
  function setForce() {
    driveFlow(step, world.setCounterflow, true)
  }
  function restore(source: Frozen) {
    bytes.set(source.memory)
    step = source.step
    setForce()
  }
  function stamp(pairs: number, contacts: number) {
    if (!pairs || !contacts) {
      throw new Error('没有有效碰撞样本')
    }
    return `${pairs}/${contacts}/${poseCheck(pose)}`
  }
  function advance() {
    world.advance(1 / 60, timing)
    if (world.stats.steps !== 1) {
      throw new Error('物理步数异常')
    }
    step++
  }
  return {
    get step() { return step },
    save(): Frozen { return { memory: bytes.slice(), step } },
    march(target: number, budget: number) {
      const start = Date.now()
      while (step < target) {
        setForce()
        advance()
        if (Date.now() - start >= budget) {
          break
        }
      }
      return step
    },
    measure(source: Frozen, debug: boolean): Reading {
      restore(source)
      const hits = world.contactCounts(debug)
      const points = world.contactPoints(debug)
      // 小档位合并连续步，压低 Date 的 1 ms 量化误差；万体仍逐步对照。
      const n = Math.ceil(5000 / count)
      let solve = 0
      let pairs = 0
      let contacts = 0
      const begin = now()
      for (let i = 0; i < n; i++) {
        if (i) {
          setForce()
        }
        advance()
        solve += timing.solve
        pairs += world.stats.candidatePairs
        contacts += world.stats.contacts
      }
      const ms = now() - begin
      if (ms < 0) {
        throw new Error('测量时钟回退')
      }
      if (debug && (!hits || !points?.[0])) {
        throw new Error('缺少碰撞调试输出')
      }
      return { ms: ms / n, solve: solve / n, stamp: stamp(pairs, contacts) }
    },
    // 配置调试开关和恢复副本均不计时。每轮从真实输入出发，先测建索引，再走原地扫描。
    profile(source: Frozen, mode: number): Phases {
      restore(source)
      const kernel = instance.exports as Probe
      driveFlow(step, (x, y, z) => {
        if (kernel.profileIntegrate(1 / 60, x, y, z, 1)) {
          throw new Error('诊断积分失败')
        }
      }, true)
      const counts = new Int32Array(bytes.buffer, kernel.stats(), 2)
      const counters = new Uint32Array(bytes.buffer, kernel.probeStats(), 6)
      const passes: string[] = []
      const before = mode === 1 ? (scratch ??= new Uint8Array(bytes.length)) : undefined
      let total = 0
      let index = 0
      for (let pass = 0; pass < 4; pass++) {
        const first = Number(!pass)
        if (before) {
          before.set(bytes)
          const repeats = kernel.probeRepeats()
          for (let i = 0; i < repeats; i++) {
            const start = now()
            kernel.probeRound(1, first)
            index += (now() - start) / repeats
            bytes.set(before)
          }
        }
        // 索引探针的反复拷贝会改变缓存状态，不能拿这一组做 SAT 和球检测的对照。
        const start = now()
        const changed = kernel.probeRound(before ? 0 : mode, first)
        total += now() - start
        if (changed < 0) {
          throw new Error('无效的探针阶段')
        }
        passes.push(counters.join('/'))
        if (!changed) {
          break
        }
      }
      kernel.profilePack()
      return { total, index, repeat: kernel.probeRepeats(), passes, stamp: stamp(counts[1]!, counts[0]!) }
    },
  }
}

export function range(samples: number[]) {
  const sorted = samples.slice().sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const median = (sorted[mid]! + sorted[sorted.length - mid - 1]!) / 2
  return `${median.toFixed(2)} [${sorted[0]!.toFixed(2)}, ${sorted[sorted.length - 1]!.toFixed(2)}]`
}

/** 差分保留负值，接近计时噪声的阶段不能宣称为零开销。 */
export function phaseCosts(rows: Phases[]) {
  const base = rows[0]!
  for (const row of rows) {
    verifyStamp(row.stamp, base.stamp)
    verifyStamp(row.passes.join(';'), base.passes.join(';'))
  }
  const diff = (a: number, b: number) => (rows[a]!.total - rows[b]!.total) / base.repeat
  const index = rows[1]!.index
  const sat = diff(2, 0)
  const manifold = diff(3, 2)
  const sphere = diff(4, 0)
  const impulse = diff(6, 5)
  const other = base.total - index - sat - manifold - sphere - impulse
  return [base.total, index, sat, manifold, sphere, impulse, other]
}
