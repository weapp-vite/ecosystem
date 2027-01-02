import type { Frozen } from './denseDiagnostic'
import type { Sequential } from './impulseTrial'
import type { Instances, Progress, SolverOptions } from './solverBreakdown'
import { poseCheck } from './denseArchive.ts'
import { fixedWorld } from './denseDiagnostic.ts'
import { audit, describe, kinetic, record, series } from './impulseTrial.ts'
import { compareWorlds, paired } from './solverBreakdown.ts'

const masks = [0, 1, 3, 7]
const stages = ['施力积分', '接触建表', '速度与压紧', '首次投影', '局部补检', '剩余投影', '末轮补检', '位姿生成']

function counters(kernel: Sequential, timed = false) {
  return new Uint32Array(kernel.memory.buffer, kernel.sequentialStats(), timed ? 13 : 9)
}

/** 必须匹配同一步的碰撞和回退路径，不能只比较碰撞后的近似位置。 */
function checkStep(a: Uint32Array, b: Uint32Array, reference: { contacts: number, candidates: number }, current: { contacts: number, candidates: number }) {
  if (a[0]! + a[1]! + a[2]! + a[8]! !== 1 || a.length !== 9
    || a.some((n, i) => n !== b[i]) || reference.contacts !== current.contacts || reference.candidates !== current.candidates) {
    throw new Error('求解路径、候选、接触或补检计数不同')
  }
}

function ledger() {
  const sums = masks.map(() => new Float64Array(stages.length))
  const work = new Float64Array(4)
  let samples = 0
  return {
    add(index: number, times: number[], stats: Uint32Array) {
      const group = sums[index]!
      for (const [k, cost] of times.entries()) {
        group[k] = group[k]! + cost
      }
      if (index === masks.length - 1) {
        samples++
        for (let k = 0; k < work.length; k++) {
          work[k] = work[k]! + stats[9 + k]!
        }
      }
    },
    result() {
      if (!samples) {
        return '未采到无回退分段'
      }
      const avg = (total: number) => (total / samples).toFixed(2)
      const total = sums.map(costs => costs.reduce((a, b) => a + b, 0))
      const base = sums[0]!
      const fast = sums[3]!
      const rows = stages.map((name, i) => `${name} ${avg(base[i]!)} → ${avg(fast[i]!)}`)
      const costs = (index: number, ...phases: number[]) => avg(phases.reduce((sum, k) => sum + sums[index]![k]! - sums[index - 1]![k]!, 0))
      return `冻结诊断 × ${samples} 步 · ms/步（独立插桩，不计入正式成绩）
全关 → 全开 ${avg(total[0]!)} → ${avg(total[3]!)}
${rows.join('\n')}
逐项开关差值（负值为省时） · 格键 ${costs(1, 4, 6)} · 分离证据 ${costs(2, 1, 4, 6)} · 速度剪枝 ${costs(3, 2)}
每步复用格键 ${avg(work[0]!)} · 分离面写入 ${avg(work[1]!)} · 安全拒绝 ${avg(work[2]!)} · 跳过锚点 ${avg(work[3]!)}`
    },
  }
}

/** 只有诊断实例回放快照；正式两路保持连续轨迹，定时不含逐位比较与终态审计。 */
export function* compareLocality(instances: Instances, plan: SolverOptions): Generator<Progress, Progress> {
  const { count, warm, steps, probes } = plan
  const worlds = [fixedWorld(instances[0], count), fixedWorld(instances[1], count), fixedWorld(instances[2], count)] as const
  const kernels = instances.map(vm => vm.exports as Sequential)
  const [original, tuned, replay] = worlds
  let done = 0
  for (const [i, world] of worlds.entries()) {
    while (world.step < warm) {
      const previous = world.step
      const at = world.march(warm, 90)
      done += at - previous
      yield { done, stage: `同步初态 ${done}/${warm * worlds.length}` }
    }
    if (i) {
      compareWorlds(original, world)
    }
    kernels[i]!.setSequential(1)
  }
  const baseline = series()
  const candidate = series()
  const buffer = new Float32Array(count * 7)
  const a = counters(kernels[0]!)
  const b = counters(kernels[1]!)
  const c = counters(kernels[2]!, true)
  const phases = ledger()
  const control = tuned.save()
  let input: Frozen | undefined
  let used = 0
  let peak = 0
  let repairs = 0
  let skipped = 0
  let overflow = 0
  let mixed = 0
  for (let i = 0; i < steps; i++) {
    const reversed = i % 2 === 1
    const left = reversed ? record(candidate, tuned, buffer) : record(baseline, original, buffer)
    const right = reversed ? record(baseline, original, buffer) : record(candidate, tuned, buffer)
    checkStep(a, b, left, right)
    compareWorlds(original, tuned)
    used += b[0]!
    overflow += b[1]!
    mixed += b[8]!
    repairs += b[5]!
    skipped += b[6]!
    peak = Math.max(peak, b[7]!)
    done += 2
    yield { stage: `SI 逐位对照 ${i + 1}/${steps}`, done }
    if (i < probes) {
      if (used !== i + 1) {
        done += masks.length
        continue
      }
      input = replay.save(input)
      for (let j = 0; j < masks.length; j++) {
        const group = reversed ? masks.length - 1 - j : j
        if (j) {
          replay.restore(input)
        }
        const sample = replay.measureSequential(masks[group]!)
        checkStep(a, c, left, sample)
        compareWorlds(original, replay)
        phases.add(group, sample.times, c)
        yield { stage: `第 ${warm + i + 1} 步 · 诊断 ${j + 1}/${masks.length}`, done: ++done }
      }
    }
  }
  const digest = poseCheck(buffer)
  const energy = kinetic(tuned, count)
  const siDepth = audit(kernels[1]!)
  tuned.restore(control)
  kernels[1]!.setSequential(0)
  for (let i = 0; i < steps; i++) {
    tuned.sample(false, buffer)
    yield { stage: `精确路径复核 ${i + 1}/${steps}`, done: ++done }
  }
  const exact = kinetic(tuned, count)
  const exactDepth = audit(kernels[1]!)
  const diff = 100 * (energy / exact - 1)
  const valid = Math.abs(diff) < 5 && siDepth.p99 < 0.01 && siDepth.peak < 0.05
  const mean = candidate.times.reduce((sum, n) => sum + n, 0) / steps
  const goal = used === steps && valid && warm === 60 && steps === 20 && count === 10000
    ? mean < 80 ? '低于 80 ms/步' : '未低于 80 ms/步'
    : '不判定速度目标'
  const comparison = used === steps && valid
    ? `P20-3 → P20-4 · ${paired(baseline.times, candidate.times, -1)}\n先旧版 ${paired(baseline.times, candidate.times, 0)}\n先新版 ${paired(baseline.times, candidate.times, 1)}`
    : '存在回退或末态不合格，不报告加速比'
  const line = `SI ${used}/${steps} 步 · 容量回退 ${overflow} · 补检混合 ${mixed} · 其他回退 ${steps - used - overflow - mixed}
${goal} · 末态检查${valid ? '通过' : '未通过'}
${comparison}
旧版 ${describe(baseline)}
新版 ${describe(candidate)}
SI 逐步 f64、位姿与补检计数一致 · 末态摘要 ${digest}
每步补检 ${(repairs / steps).toFixed(2)} · 跳过旧对 ${(skipped / steps).toFixed(2)} · 约束表峰值 ${peak} B · 每实例 ${kernels[1]!.memory.buffer.byteLength / 1024} KiB

${phases.result()}

末态动能 · 精确 ${exact.toFixed(3)} / SI ${energy.toFixed(3)} · 相对差 ${diff.toFixed(3)}%
精确 ${exactDepth.text}
SI ${siDepth.text}`
  return { stage: used !== steps ? '已结束 · 存在回退' : valid ? '对照完成 · 逐位一致' : '末态检查未通过', done: done + 1, line }
}
