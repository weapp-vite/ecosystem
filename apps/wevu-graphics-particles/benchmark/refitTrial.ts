import type { Frozen } from './denseDiagnostic'
import type { Sequential } from './impulseTrial'
import type { Progress, SolverOptions } from './solverBreakdown'
import { poseCheck } from './denseArchive.ts'
import { fixedWorld } from './denseDiagnostic.ts'
import { audit, describe, kinetic, record, series } from './impulseTrial.ts'
import { compareWorlds, paired, solverOptions } from './solverBreakdown.ts'

interface Instance { exports: unknown }
interface Incremental extends Sequential { setIncremental: (flags: number) => number }
const refit = 1
const prune = 2
const persistent = 4
const rebuild = 8

function create(vm: Instance, count: number, mode?: number) {
  const scene = fixedWorld(vm, count)
  const kernel = vm.exports as Incremental
  const stats = new Uint32Array(kernel.memory.buffer, kernel.sequentialStats(), mode === undefined ? 9 : 14)
  const row = series()
  function configure(flags: number) {
    if (kernel.setIncremental(flags) !== 0) {
      throw new Error('增量内核不支持所选路径')
    }
  }
  if (mode !== undefined) {
    configure(mode)
  }
  return { scene, kernel, stats, row, configure }
}

type Arm = ReturnType<typeof create>
type Sample = ReturnType<typeof record>

function same(a: Arm, b: Arm, x: Sample, y: Sample) {
  compareWorlds(a.scene, b.scene)
  if (x.contacts !== y.contacts || x.candidates !== y.candidates || a.stats.some((v, i) => i < 9 && v !== b.stats[i])) {
    throw new Error(`第 ${x.step} 步候选、接触或补检路径不同`)
  }
}

function countPath(stats: Uint32Array) {
  if (stats[0]! + stats[1]! + stats[2]! + stats[8]! !== 1) {
    throw new Error('单步 SI 路径计数异常')
  }
  return stats[0]!
}

/** 固定 ABI 的累计项、峰值和路径计数分别处理。 */
function pathCounts() {
  return {
    oldSteps: 0,
    fastSteps: 0,
    incrementalSteps: 0,
    passes: 0,
    refreshed: 0,
    reused: 0,
    protectedSteps: 0,
    repairs: 0,
    overflow: 0,
    incompatible: 0,
    mixed: 0,
    peak: 0,
    add(old: Uint32Array, fast: Uint32Array) {
      this.oldSteps += countPath(old)
      this.fastSteps += countPath(fast)
      this.incrementalSteps += Number(fast[9]! > 0)
      this.passes += fast[9]!
      this.refreshed += fast[10]!
      this.reused += fast[11]!
      this.protectedSteps += fast[13]!
      this.repairs += fast[5]!
      this.overflow += fast[1]!
      this.incompatible += fast[2]!
      this.mixed += fast[8]!
      this.peak = Math.max(this.peak, fast[7]!)
    },
  }
}

/** 正式组连续运行。速度组只切换剪枝位，重建组沿用相同名次和补检时机但重建全部格位。 */
export function* compareRefit(vms: [Instance, Instance, Instance, Instance], plan: SolverOptions): Generator<Progress, Progress> {
  const { count, warm, steps } = plan
  const old = create(vms[0], count)
  const fast = create(vms[1], count, refit | prune | persistent)
  const reference = create(vms[2], count, refit | rebuild)
  const probe = create(vms[3], count, 0)
  let done = 0
  for (const arm of [old, fast, reference, probe]) {
    while (arm.scene.step < warm) {
      const before = arm.scene.step
      done += arm.scene.march(warm, 90) - before
      yield { stage: `同步初态 ${done}/${warm * 4}`, done }
    }
    if (arm !== old) {
      compareWorlds(old.scene, arm.scene)
    }
    arm.kernel.setSequential(1)
  }
  const control = old.scene.save()
  const bodies = old.scene.stateWords.length / 64
  const packed = new Float32Array(count * 7)
  const pruned = series()
  const counts = pathCounts()
  let snapshot: Frozen | undefined
  let skipped = 0
  let rebuilt = 0
  for (let i = 0; i < steps; i++) {
    const reverse = i % 2 === 1
    const first = reverse ? fast : old
    const second = reverse ? old : fast
    const left = record(first.row, first.scene, packed)
    const right = record(second.row, second.scene, packed)
    const a = reverse ? right : left
    const b = reverse ? left : right
    counts.add(old.stats, fast.stats)
    done += 2
    yield { stage: `整步对照 ${i + 1}/${steps}`, done }

    const check = record(reference.row, reference.scene, packed)
    same(fast, reference, b, check)
    if (fast.stats[9] !== reference.stats[9] || reference.stats[10] !== reference.stats[9]! * bodies
      || fast.stats[10]! > reference.stats[10]!) {
      throw new Error(`第 ${i + 1} 步索引覆盖计数异常`)
    }
    rebuilt += reference.stats[10]!
    yield { stage: `全量重建复核 ${i + 1}/${steps}`, done: ++done }

    snapshot = probe.scene.save(snapshot)
    for (let j = 0; j < 2; j++) {
      if (j) {
        probe.scene.restore(snapshot)
      }
      const enabled = reverse ? j === 0 : j === 1
      probe.configure(enabled ? prune : 0)
      const sample = record(enabled ? pruned : probe.row, probe.scene, packed)
      same(old, probe, a, sample)
      skipped += probe.stats[12]!
    }
    done += 2
    yield { stage: `速度剪枝单测 ${i + 1}/${steps}`, done }
  }
  const { fastSteps, oldSteps, incrementalSteps, refreshed, reused, protectedSteps, repairs, overflow, incompatible, mixed, peak } = counts
  const pose = fast.scene.poseWords
  const digest = poseCheck(new Float32Array(pose.buffer, pose.byteOffset, pose.length))
  const energy = kinetic(fast.scene, count)
  const depth = audit(fast.kernel)
  const prior = audit(old.kernel)
  old.scene.restore(control)
  old.kernel.setSequential(0)
  for (let i = 0; i < steps; i++) {
    old.scene.sample(false, packed)
    yield { stage: `精确路径复核 ${i + 1}/${steps}`, done: ++done }
  }
  const exact = kinetic(old.scene, count)
  const standard = audit(old.kernel)
  const drift = 100 * (energy / exact - 1)
  const quality = Math.abs(drift) < 5 && depth.p99 < 0.01 && depth.peak < 0.05
  const matched = oldSteps === steps && fastSteps === steps && incrementalSteps === steps && protectedSteps === 0 && counts.passes === 2 * steps
  const full = solverOptions(false)
  const mean = (n: number) => (n / steps).toFixed(2)
  const goal = matched && quality && warm === full.warm && steps === full.steps && count === full.count
    ? fast.row.times.reduce((a, b) => a + b, 0) / steps < 80 ? '低于 80 ms/步' : '未低于 80 ms/步'
    : '不判定性能目标'
  const comparison = matched && quality
    ? `P20-3 → P20-5 · ${paired(old.row.times, fast.row.times, -1)}\n先旧版 ${paired(old.row.times, fast.row.times, 0)}\n先新版 ${paired(old.row.times, fast.row.times, 1)}`
    : '回退、增量样本不足或末态未过，不报告加速比'
  const line = `增量 ${incrementalSteps}/${steps} 步 · 深挤压保护 ${protectedSteps} · 容量回退 ${overflow} · 模式回退 ${incompatible} · 混合 ${mixed}
${goal} · 末态检查${quality ? '通过' : '未通过'}
${comparison}
旧版 ${describe(old.row)}
新版 ${describe(fast.row)}

同内核速度剪枝关 → 开 · ${oldSteps === steps ? paired(probe.row.times, pruned.times, -1) : '有回退'}
每步跳过 ${mean(skipped)} 个锚点 · 与旧 SI 逐位一致
增量与同序全量建格逐步 f64、位姿和接触一致 · 摘要 ${digest}
每步增量补检 ${mean(counts.passes)} 轮 · 更新格键 ${mean(refreshed)} / ${mean(rebuilt)} · 补检命中 ${mean(repairs)} · 跨步流形命中 ${mean(reused)}
约束表峰值 ${peak} B · 4 个实例 × ${fast.kernel.memory.buffer.byteLength / 1024} KiB（不含快照）

末态动能 · 精确 ${exact.toFixed(3)} / 新版 ${energy.toFixed(3)} · 相对差 ${drift.toFixed(3)}%
精确 ${standard.text}
旧版 ${prior.text}
新版 ${depth.text}`
  return { stage: !matched ? '已完成 · 增量未覆盖全程' : quality ? '对照完成 · 两组复核通过' : '末态检查未通过', line, done: done + 1 }
}
