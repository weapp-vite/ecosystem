import type { Sequential } from './impulseTrial'
import type { Progress, SolverOptions } from './solverBreakdown'
import { poseCheck } from './denseArchive.ts'
import { fixedWorld, loads } from './denseDiagnostic.ts'
import { driveFlow } from './denseForce.ts'
import { audit, kineticState } from './impulseTrial.ts'
import { equalWords } from './solverBreakdown.ts'

interface VM { exports: unknown }
interface Modules {
  baseline: () => Promise<VM>
  matrix: VM
  outline: VM
  o3: VM
  os: VM
  js: VM
  single: VM
}
interface Kernel extends Sequential {
  abi: () => number
  state: () => number
  stats: () => number
  init: (count: number) => number
  poses: (start: number) => number
  stepDriven: (dt: number, rounds: number, x: number, y: number, z: number) => number
}

const number = (value: number) => value.toFixed(3)
const stepSeconds = 1 / 60

/** 只有原版实例交给生产装载器。其余实例每档重新初始化，不在不同二进制间复制整块线性内存。 */
function lane(vm: VM, label: string, count: number, seed?: Float64Array, single = false) {
  const k = vm.exports as Kernel
  const buffer = k.memory.buffer
  if (k.abi() !== (single ? 3 : 1) || buffer.byteLength !== 4194304) {
    throw new Error(`${label} ABI 或内存不符`)
  }
  const state = new (single ? Float32Array : Float64Array)(buffer, k.state(), (count + 6) * 32)
  k.setSequential(0)
  if (seed) {
    state.set(seed)
    if (k.init(count + 6)) {
      throw new Error(`${label} 建场异常`)
    }
  }
  const start = k.poses(6)
  if (!start) {
    throw new Error(`${label} 无位姿流`)
  }
  const pose = new Float32Array(buffer, start, count * 7)
  const stateWords = new Uint32Array(buffer, state.byteOffset, state.byteLength / 4)
  const poseWords = new Uint32Array(buffer, start, pose.length)
  const contacts = new Int32Array(buffer, k.stats(), 2)
  const si = new Uint32Array(buffer, k.sequentialStats(), 9)
  const times: number[] = []
  let used = 0
  let total = 0
  let pairs = 0
  let hits = 0
  return {
    k,
    label,
    state,
    stateWords,
    pose,
    poseWords,
    contacts,
    si,
    run(measure: boolean, x: number, y: number, z: number) {
      const before = Date.now()
      const status = k.stepDriven(stepSeconds, 4, x, y, z)
      const elapsed = Date.now() - before
      if (status || elapsed < 0 || k.memory.buffer !== buffer || contacts[0]! <= 0 || contacts[1]! < contacts[0]!) {
        throw new Error(`${label} 步进、时钟或碰撞样本无效`)
      }
      if (measure) {
        if (si[0]! + si[1]! + si[2]! + si[8]! !== 1) {
          throw new Error(`${label} 求解路径不完整`)
        }
        used += si[0]!
        hits += contacts[0]!
        pairs += contacts[1]!
        total += elapsed
        times.push(elapsed)
      }
    },
    get comparable() { return times.length > 0 && used === times.length && total > 0 },
    get mean() { return total / times.length },
    get steady() { return (total - times[0]!) / (times.length - 1) },
    describe() {
      const n = times.length
      const sorted = times.slice().sort((a, b) => a - b)
      const p95 = sorted[Math.ceil(n * 0.95) - 1]!
      return `${label} ${total ? number(total / n) : '低于分辨率'}/${p95}/${times[0]} · SI ${used}/${n}`
    },
    work() { return `${number(pairs / times.length)}/${number(hits / times.length)}` },
  }
}

type Lane = ReturnType<typeof lane>

function match(reference: Lane, other: Lane, step: number) {
  const id = `${other.label} 第 ${step} 步`
  equalWords(reference.stateWords, other.stateWords, `${id} f64`)
  equalWords(reference.poseWords, other.poseWords, `${id} 位姿`)
  equalWords(reference.si, other.si, `${id} SI`)
  if (reference.contacts[0] !== other.contacts[0] || reference.contacts[1] !== other.contacts[1]) {
    throw new Error(`${id} 候选与命中数不同`)
  }
}

function distance(a: Lane, b: Lane) {
  let sum = 0
  let peak = 0
  for (let i = 6 * 32; i < a.state.length; i += 32) {
    const x = a.state[i]! - b.state[i]!
    const y = a.state[i + 1]! - b.state[i + 1]!
    const z = a.state[i + 2]! - b.state[i + 2]!
    const d2 = x * x + y * y + z * z
    sum += d2
    peak = Math.max(peak, d2)
  }
  if (!Number.isFinite(sum)) {
    throw new TypeError('位置误差非有限值')
  }
  return { rms: Math.sqrt(sum / (a.state.length / 32 - 6)), peak: Math.sqrt(peak) }
}

function change(original: Lane, candidate: Lane) {
  if (!original.comparable || !candidate.comparable) {
    return '不比较'
  }
  const value = (candidate.mean / original.mean - 1) * 100
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}%`
}

function report(count: number, plan: SolverOptions, arms: readonly [Lane, Lane, Lane, Lane, Lane, Lane, Lane], warmError: number) {
  const [old, matrix, outline, o3, os, js, single] = arms
  const difference = distance(old, single)
  const last = plan.warm + plan.steps
  const energy = kineticState(old.state, count, last)
  const drift = 100 * (kineticState(single.state, count, last) / energy - 1)
  const a = audit(old.k)
  const b = audit(single.k)
  const safe = Math.abs(drift) < 5 && b.p99 < 0.01 && b.peak < 0.05
  const load = `${count} 体 · f64 摘要 ${poseCheck(old.pose)} · 候选/接触 ${old.work()}`
  const comparable = old.comparable && js.comparable
  const jsRatio = comparable ? `${(js.mean / old.mean).toFixed(2)}×` : '不比较'
  const steady = comparable && old.steady > 0 && js.steady > 0 ? `${(js.steady / old.steady).toFixed(2)}×` : '不比较'
  return `${load}
${arms.map(arm => arm.describe()).join('\n')}
矩阵 ${change(old, matrix)} · 非内联 ${change(old, outline)} · JS/WASM ${jsRatio}（去首步 ${steady}）
同为非内联，O3 ${change(outline, o3)} · Os ${change(outline, os)}
F32 候选/接触 ${single.work()} · 位置 RMS 预热 ${number(warmError)} → 末态 ${number(difference.rms)} · 最大 ${number(difference.peak)}
F32 对 F64 动能 ${drift.toFixed(3)}% · 穿透 P99/峰值 F64 ${a.p99.toFixed(6)}/${a.peak.toFixed(6)} · F32 ${b.p99.toFixed(6)}/${b.peak.toFixed(6)} · ${safe ? '未超阈值' : '超阈值'}`
}

/** 轮换起始内核，每两步正反交替。预热用相同精确路径，正式施力相位不归零。 */
export async function* compareExecution(modules: Modules, plan: SolverOptions, sizes: string): AsyncGenerator<Progress, Progress> {
  const rows: string[] = []
  let done = 0
  let fallback = false
  for (const count of loads) {
    const vm = await modules.baseline()
    const initial = fixedWorld(vm, count).stateWords
    const seed = new Float64Array(initial.buffer, initial.byteOffset, initial.byteLength / 8)
    const old = lane(vm, 'O2', count)
    const single = lane(modules.single, 'F32', count, seed, true)
    const arms = [
      old,
      lane(modules.matrix, '矩阵', count, seed),
      lane(modules.outline, 'O2 非内联', count, seed),
      lane(modules.o3, 'O3 非内联', count, seed),
      lane(modules.os, 'Os 非内联', count, seed),
      lane(modules.js, 'JS', count, seed),
      single,
    ] as const
    if (new Set(arms.map(a => a.state.buffer)).size !== arms.length) {
      throw new Error('实验内核复用了同一份内存')
    }
    let warmError = 0
    let slice = Date.now()
    const force: [number, number, number] = [0, 0, 0]
    const update = (x: number, y: number, z: number) => {
      force[0] = x
      force[1] = y
      force[2] = z
    }
    for (let i = 0; i < plan.warm + plan.steps; i++) {
      const measure = i >= plan.warm
      if (i === plan.warm) {
        warmError = distance(old, single).rms
        for (const arm of arms) {
          arm.k.setSequential(1)
        }
      }
      driveFlow(i, update, true)
      const round = measure ? i - plan.warm : i
      for (let j = 0; j < arms.length; j++) {
        const index = (Math.floor(round / 2) + (round % 2 ? arms.length - 1 - j : j)) % arms.length
        arms[index]!.run(measure, force[0], force[1], force[2])
        done++
        if (Date.now() - slice >= 90) {
          yield { stage: `${count} 体 · ${measure ? '采样' : '预热'} ${round + 1}/${measure ? plan.steps : plan.warm}`, done }
          slice = Date.now()
        }
      }
      // 预热也决定后续轨迹；即使差异在下一步消失也不能略过。
      for (let j = 1; j < arms.length - 1; j++) {
        match(old, arms[j]!, i + 1)
      }
    }
    rows.push(report(count, plan, arms, warmError))
    fallback ||= arms.some(arm => !arm.comparable)
  }
  const line = `六档完成 · 6 种 F64 路径预热与采样逐步一致（含纯 JS）
均值/P95/首个 SI 步 ms · 百分比为耗时变化 · JS/WASM < 1 表示 JS 更快
F32 阈值：动能差绝对值 < 5%、穿透 P99 < 0.01、峰值 < 0.05；不代表同轨。\n\n${rows.join('\n\n')}
内核原始/Brotli 字节 · ${sizes}
6 个 WASM 和 1 个 JS 执行区，每个 4096 KiB，不代表进程占用。`
  return { done: done + 1, stage: fallback ? '对照完成 · 有回退或低于时钟分辨率' : '对照完成 · 同轨复核通过', line }
}
