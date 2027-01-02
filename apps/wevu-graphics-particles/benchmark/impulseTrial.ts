import type { Progress, SolverOptions } from './solverBreakdown'
import { poseCheck } from './denseArchive.ts'
import { fixedWorld } from './denseDiagnostic.ts'
import { compareWorlds, paired, solverOptions } from './solverBreakdown.ts'

interface Instance { exports: unknown }
export interface Sequential {
  memory: { buffer: ArrayBuffer }
  setSequential: (enabled: number) => void
  sequentialStats: () => number
  measureDepths: () => number
  depths: () => number
}
type Scene = ReturnType<typeof fixedWorld>
const fixed = (value: number) => value.toFixed(3)

/** 对照实验按内核真实标量宽度读取同一组刚体字段。 */
export function kineticState(state: Float64Array | Float32Array, count: number, step: number) {
  let energy = 0
  if (!state.every(Number.isFinite)) {
    throw new Error('求解状态出现非有限值')
  }
  for (let i = 6 * 32; i < state.length; i += 32) {
    const inverse = state[i + 16]!
    for (let k = 0; k < 3; k++) {
      const p = state[i + k]!
      if (p < 0 || p > (k === 2 ? count / 100 : 10)) {
        throw new Error(`第 ${step} 步刚体 ${i / 32} 越界`)
      }
      energy += state[i + 3 + k]! ** 2 / inverse + state[i + 9 + k]! * state[i + 28 + k]!
    }
  }
  if (!Number.isFinite(energy) || energy <= 0) {
    throw new Error('无效的机械能样本')
  }
  return energy / 2
}

/** 只统计动态体平动和转动动能；外力持续做功，不把总能量变化当作无耗散基准。 */
export function kinetic(scene: Scene, count: number) {
  const words = scene.stateWords
  const state = new Float64Array(words.buffer, words.byteOffset, words.byteLength / 8)
  return kineticState(state, count, scene.step)
}

/** 终态在同一 SI 实例内独立扫描，关闭求解和计时。 */
export function audit(kernel: Sequential) {
  const n = kernel.measureDepths()
  if (n <= 0) {
    throw new Error('穿透样本缺失或超出审计容量')
  }
  const depths = new Float32Array(kernel.memory.buffer, kernel.depths(), n).sort()
  const p99 = depths[Math.ceil(n * 0.99) - 1]!
  const peak = depths[n - 1]!
  if (!(depths[0]! >= 0 && Number.isFinite(peak))) {
    throw new Error('终态穿透深度无效')
  }
  return { p99, peak, text: `${n} 对 · 穿透 P99/峰值 ${p99.toFixed(6)} / ${peak.toFixed(6)}` }
}

export function series() {
  return { times: [] as number[], contacts: 0, pairs: 0 }
}
export function record(row: ReturnType<typeof series>, scene: Scene, output: Float32Array) {
  const sample = scene.sample(false, output)
  if (sample.contacts <= 0 || sample.candidates < sample.contacts) {
    throw new Error('场景失去有效碰撞')
  }
  row.times.push(sample.kernel)
  row.contacts += sample.contacts
  row.pairs += sample.candidates
  return sample
}
export function describe(row: ReturnType<typeof series>) {
  const n = row.times.length
  const times = row.times.slice().sort((a, b) => a - b)
  const mean = times.reduce((sum, value) => sum + value, 0) / n
  if (!(mean > 0)) {
    throw new Error('采样低于时钟分辨率')
  }
  return `均值 ${fixed(mean)} ms · P50/P95 ${times[Math.ceil(n / 2) - 1]}/${times[Math.ceil(n * 0.95) - 1]} · 候选/接触 ${fixed(row.pairs / n)}/${fixed(row.contacts / n)}`
}

/** 精确路径共同预热；之后输入相同而轨迹可分化。重放控制组验证测量内核没有偷偷改变精确路径。 */
export function* compareImpulses(instances: [Instance, Instance], options: SolverOptions): Generator<Progress, Progress> {
  const { count, warm, steps } = options
  const kernel = instances[1].exports as Sequential
  const original = fixedWorld(instances[0], count)
  const candidate = fixedWorld(instances[1], count)
  const stats = new Uint32Array(kernel.memory.buffer, kernel.sequentialStats(), 9)
  let done = 0
  for (const scene of [original, candidate]) {
    while (scene.step < warm) {
      const before = scene.step
      const at = scene.march(warm, 90)
      done += at - before
      yield { stage: `同步初态 ${done}/${warm * 2}`, done }
    }
  }
  compareWorlds(original, candidate)
  const frozen = candidate.save()
  const output = new Float32Array(count * 7)
  const startEnergy = kinetic(original, count)
  const base = series()
  const si = series()
  const control = series()
  let used = 0
  let overflow = 0
  let incompatible = 0
  let mixed = 0
  let manifolds = 0
  let points = 0
  let repairs = 0
  let skipped = 0
  let peak = 0
  kernel.setSequential(1)
  for (let i = 0; i < steps; i++) {
    if (i % 2 === 0) {
      record(base, original, output)
    }
    record(si, candidate, output)
    if (stats[0]! + stats[1]! + stats[2]! + stats[8]! !== 1) {
      throw new Error('单步 SI 路径计数异常')
    }
    used += stats[0]!
    overflow += stats[1]!
    incompatible += stats[2]!
    mixed += stats[8]!
    manifolds += stats[3]!
    points += stats[4]!
    repairs += stats[5]!
    skipped += stats[6]!
    peak = Math.max(peak, stats[7]!)
    if (i % 2) {
      record(base, original, output)
    }
    done += 2
    yield { stage: `精确与 SI · ${i + 1}/${steps}`, done }
  }
  const energy = kinetic(candidate, count)
  const standard = kinetic(original, count)
  const drift = 100 * (energy / standard - 1)
  const quality = audit(kernel)
  // 审计会改动空间索引，必须先恢复同一实例，再关闭 SI 做同输入重放。
  candidate.restore(frozen)
  kernel.setSequential(0)
  for (let i = 0; i < steps; i++) {
    record(control, candidate, output)
    yield { stage: `精确回放核验 ${i + 1}/${steps}`, done: ++done }
  }
  compareWorlds(original, candidate)
  const reference = audit(kernel)
  const path = `SI ${used}/${steps} 步 · 容量回退 ${overflow} · 模式回退 ${incompatible} · 补检混合 ${mixed}`
  const time = used === steps
    ? `精确 → SI · ${paired(base.times, si.times, -1)}\n先精确 ${paired(base.times, si.times, 0)}\n先 SI ${paired(base.times, si.times, 1)}`
    : '存在回退，本轮不比较 SI 加速比'
  const plan = solverOptions(false)
  const formal = warm === plan.warm && steps === plan.steps && count === plan.count
  const qualityOK = Math.abs(drift) < 5 && quality.p99 < 0.01 && quality.peak < 0.05
  const eligible = used === steps && formal && qualityOK
  const target = eligible ? si.times.reduce((a, b) => a + b, 0) / steps < 60 ? '低于 60 ms/步' : '未低于 60 ms/步' : '不判定性能目标'
  const line = `${path}\n${target} · 末态检查${qualityOK ? '通过' : '未通过'}\n${time}
精确 ${describe(base)}
候选 ${describe(si)}
关 SI 回放 ${describe(control)}
精确回放 f64 与位姿逐位一致 · 末态摘要 ${poseCheck(output)}

每步：流形 ${fixed(manifolds / steps)} · 锚点 ${fixed(points / steps)} · 补检命中 ${fixed(repairs / steps)} · 跳过旧对 ${fixed(skipped / steps)}
约束表峰值 ${peak} B · 每实例 ${kernel.memory.buffer.byteLength / 1024} KiB
初始动能 ${fixed(startEnergy)} · 末态精确 ${fixed(standard)} / SI ${fixed(energy)} · 相对差 ${fixed(drift)}%
精确 ${reference.text}
SI ${quality.text}`
  const stage = used !== steps ? '已结束 · 存在回退' : qualityOK ? '对照完成 · 零回退' : '末态检查未通过'
  return { stage, done: done + 1, line }
}
