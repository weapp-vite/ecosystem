import { createWasmDenseWorld3D } from '@wevu/pixijs/physics-wasm'
import { denseScene } from '../../../packages-runtime/wevu-pixijs/scripts/dense3D.mjs'
import { poseCheck } from './denseArchive.ts'
import { checkMovingBodies, driveFlow } from './denseForce.ts'

export const loads = [500, 1000, 2000, 3000, 5000, 10000]
const timer = typeof globalThis === 'undefined' ? undefined : globalThis.performance
const now = typeof timer?.now === 'function' ? timer.now.bind(timer) : Date.now
export interface Frozen { memory: Uint8Array, step: number }
export interface Reading { ms: number, solve: number, stamp: string }
interface Pass { ms: number, index: number, sort: number, counts: number[] }
export interface Phases { total: number, index: number, passes: string[], repeat: number, stamp: string, rounds: Pass[] }

interface Probe {
  profileIntegrate: (dt: number, x: number, y: number, z: number, reset: number) => number
  profilePack: () => void
  state: () => number
  siPhase: (index: number, options: number, iterations: number) => number
  probeSort: () => number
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
  const { world: scene, bodies } = denseScene(count, options => createWasmDenseWorld3D(instance, options))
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
  function advance(split = true) {
    world.advance(1 / 60, split ? timing : undefined)
    if (world.stats.steps !== 1) {
      throw new Error('物理步数异常')
    }
    step++
  }
  return {
    get step() { return step },
    restore,
    // 只比较实际刚体的 32 个 f64 槽和已发布位姿，不比较编译变体私有的临时区。
    get stateWords() { return new Uint32Array(bytes.buffer, (instance.exports as Probe).state(), world.size * 64) },
    get poseWords() { return new Uint32Array(bytes.buffer, pose.byteOffset, pose.length) },
    /** 测量普通内核，禁用热区、接触调试和差分；回包、摘要及重新装载不计入总工作。 */
    sample(split: boolean, output: Float32Array) {
      const started = Date.now()
      setForce()
      const forced = Date.now()
      advance(split)
      const solved = Date.now()
      checkMovingBodies(bodies, step - 1)
      const checked = Date.now()
      output.set(pose)
      const ended = Date.now()
      const kernel = solved - forced
      if (forced < started || kernel < 0 || checked < solved || ended < checked
        || (split && timing.integrate + timing.solve + timing.pack > kernel)) {
        throw new Error('分段计时回退')
      }
      return {
        step,
        candidates: world.stats.candidatePairs,
        contacts: world.stats.contacts,
        force: forced - started,
        kernel,
        check: checked - solved,
        copy: ended - checked,
        total: ended - started,
        started,
        ended,
        ...(split && timing),
      }
    },
    /** 诊断内核的独立切片，不与正式单调用的耗时混算。 */
    measureSequential(mask: number) {
      const kernel = instance.exports as Probe
      const times: number[] = []
      const counts = new Int32Array(bytes.buffer, kernel.stats(), 2)
      let previous = Date.now()
      function split() {
        const end = Date.now()
        if (end < previous) {
          throw new Error('分段时钟回退')
        }
        times.push(end - previous)
        previous = end
      }
      driveFlow(step, (x, y, z) => {
        if (kernel.profileIntegrate(1 / 60, x, y, z, 1)) {
          throw new Error('分段积分异常')
        }
      }, true)
      split()
      for (let i = 0; i < 6; i++) {
        const status = kernel.siPhase(i, mask, 4)
        if (status !== 0) {
          throw new Error(`SI 分段 ${i} 不可用，状态 ${status}`)
        }
        split()
      }
      kernel.profilePack()
      split()
      step++
      return { times, candidates: counts[1]!, contacts: counts[0]! }
    },
    // 每个探针现场复用一个快照，避免连续分配整块 4 MiB 的线性内存副本。
    save(previous?: Frozen): Frozen {
      if (!previous) {
        return { memory: bytes.slice(), step }
      }
      previous.memory.set(bytes)
      previous.step = step
      return previous
    },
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
    profile(source: Frozen, mode: number, detailed = false): Phases {
      restore(source)
      const kernel = instance.exports as Probe
      driveFlow(step, (x, y, z) => {
        if (kernel.profileIntegrate(1 / 60, x, y, z, 1)) {
          throw new Error('诊断积分失败')
        }
      }, true)
      const counts = new Int32Array(bytes.buffer, kernel.stats(), 2)
      const counters = new Uint32Array(bytes.buffer, kernel.probeStats(), detailed ? 12 : 6)
      const rounds: Pass[] = []
      const repeat = kernel.probeRepeats()
      const clock = detailed ? Date.now : now
      const passes: string[] = []
      const before = mode === 1 ? (scratch ??= new Uint8Array(bytes.length)) : undefined
      let total = 0
      let index = 0
      for (let pass = 0; pass < 4; pass++) {
        const first = Number(!pass)
        let sortMs = 0
        let indexMs = 0
        if (before) {
          before.set(bytes)
          for (let i = 0; i < repeat; i++) {
            if (detailed) {
              const start = clock()
              const axis = kernel.probeSort()
              const elapsed = clock() - start
              if (axis < 0 || elapsed < 0) {
                throw new Error('主轴排序探针或时钟异常')
              }
              sortMs += elapsed / repeat
              bytes.set(before)
            }
            const start = clock()
            const ok = kernel.probeRound(1, first)
            const elapsed = clock() - start
            if (ok !== 0 || elapsed < 0) {
              throw new Error('建格探针或时钟异常')
            }
            indexMs += elapsed / repeat
            bytes.set(before)
          }
          index += indexMs
        }
        // 索引探针会扰动缓存，因此差分始终取独立 mode=0 的基线。
        const start = clock()
        const changed = kernel.probeRound(before ? 0 : mode, first)
        const ms = clock() - start
        if (ms < 0) {
          throw new Error('探针时钟回退')
        }
        total += ms
        if (detailed) {
          rounds.push({ ms, index: indexMs, sort: sortMs, counts: Array.from(counters) })
        }
        if (changed < 0) {
          throw new Error('无效的探针阶段')
        }
        passes.push(counters.join('/'))
        if (!changed) {
          break
        }
      }
      kernel.profilePack()
      step++
      return { total, index, repeat, passes, rounds, stamp: stamp(counts[1]!, counts[0]!) }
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
export function phaseCosts(rows: Phases[], pass?: number) {
  if (rows.length !== 7 || !rows[0] || rows[0].repeat < 1) {
    throw new Error('缺少完整差分样本')
  }
  const base = rows[0]!
  for (const row of rows) {
    if (row.repeat !== base.repeat || (pass !== undefined && !row.rounds[pass])) {
      throw new Error('探针轮次或重复次数不一致')
    }
    verifyStamp(row.stamp, base.stamp)
    verifyStamp(row.passes.join(';'), base.passes.join(';'))
  }
  const elapsed = (mode: number) => pass === undefined ? rows[mode]!.total : rows[mode]!.rounds[pass]!.ms
  const diff = (a: number, b: number) => (elapsed(a) - elapsed(b)) / base.repeat
  const index = pass === undefined ? rows[1]!.index : rows[1]!.rounds[pass]!.index
  const sat = diff(2, 0)
  const manifold = diff(3, 2)
  const sphere = diff(4, 0)
  const impulse = diff(6, 5)
  const other = elapsed(0) - index - sat - manifold - sphere - impulse
  return [elapsed(0), index, sat, manifold, sphere, impulse, other]
}
