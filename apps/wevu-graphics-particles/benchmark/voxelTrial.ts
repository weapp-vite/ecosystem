import type { Frozen } from './denseDiagnostic'
import type { Sequential } from './impulseTrial'
import type { Instances, Progress, SolverOptions } from './solverBreakdown'
import { poseCheck } from './denseArchive.ts'
import { fixedWorld } from './denseDiagnostic.ts'
import { driveFlow } from './denseForce.ts'
import { audit, describe, kinetic, record, series } from './impulseTrial.ts'
import { compareWorlds, paired, solverOptions } from './solverBreakdown.ts'

interface Voxel extends Sequential {
  setVoxelMatrix: (enabled: number) => void
  profileIntegrate: (dt: number, x: number, y: number, z: number, reset: number) => number
  voxelStage: (index: number) => number
  profilePack: () => void
}

function create(vm: Instances[number], count: number, matrix?: boolean) {
  const scene = fixedWorld(vm, count)
  const kernel = vm.exports as Voxel
  const stats = new Uint32Array(kernel.memory.buffer, kernel.sequentialStats(), matrix === undefined ? 9 : 15)
  if (matrix !== undefined) {
    kernel.setVoxelMatrix(Number(matrix))
  }
  const row = series()
  let steps = 0
  return {
    scene,
    kernel,
    stats,
    row,
    get steps() { return steps },
    sample(output: Float32Array) {
      const sample = record(row, scene, output)
      if (stats[0]! + stats[1]! + stats[2]! + stats[8]! !== 1) {
        throw new Error('单步 SI 路径计数异常')
      }
      steps += stats[0]!
      return sample
    },
  }
}

type Arm = ReturnType<typeof create>

/** 同一实例的冻结现场。单独计时，不将省略补检的结果作为下一步输入。 */
function floorProbe(arm: Arm) {
  const { kernel, scene } = arm
  const labels = ['施力积分', '建格与候选', '筛选与流形', '速度与压紧', '四轮位置', '位姿打包']
  const times = new Float64Array(labels.length)
  const costs = new Float64Array(labels.length)
  let frozen: Frozen | undefined
  let samples = 0
  let rejected = 0
  return {
    sample() {
      frozen = scene.save(frozen)
      kernel.setVoxelMatrix(1)
      let begin = Date.now()
      function mark(index: number) {
        const end = Date.now()
        if (end < begin) {
          throw new Error('探针时钟回退')
        }
        costs[index] = end - begin
        begin = end
      }
      try {
        driveFlow(scene.step, (x, y, z) => {
          if (kernel.profileIntegrate(1 / 60, x, y, z, 1)) {
            throw new Error('探针积分异常')
          }
        }, true)
        mark(0)
        for (let i = 0; i < 4; i++) {
          const status = kernel.voxelStage(i)
          if (status === -2 || status === -3) {
            rejected++
            return
          }
          if (status !== 0) {
            throw new Error(`网格探针阶段 ${i} 状态 ${status}`)
          }
          mark(i + 1)
        }
        kernel.profilePack()
        mark(5)
        for (let i = 0; i < costs.length; i++) {
          times[i] = times[i]! + costs[i]!
        }
        samples++
      }
      finally {
        scene.restore(frozen)
      }
    },
    get complete() { return samples > 0 && rejected === 0 },
    result() {
      if (rejected || !samples) {
        return `下限诊断不完整 · 有效 ${samples} · 容量不足 ${rejected}`
      }
      const mean = (n: number) => (n / samples).toFixed(2)
      const parts = labels.map((label, i) => `${label} ${mean(times[i]!)}`)
      return `下限诊断 × ${samples} 步 · 无补检 ${mean(times.reduce((a, b) => a + b))} ms/步（非正式成绩）\n${parts.join(' · ')}`
    },
  }
}

function verifySAT(matrix: Arm, scalar: Arm, a: ReturnType<Arm['sample']>, b: ReturnType<Arm['sample']>) {
  compareWorlds(matrix.scene, scalar.scene)
  if (a.candidates !== b.candidates || a.contacts !== b.contacts || scalar.stats[13] !== 0
    || scalar.stats.some((v, k) => k !== 13 && v !== matrix.stats[k])) {
    throw new Error(`第 ${a.step} 步标量和矩阵 SAT 候选、接触或路径不一致`)
  }
}

/** 主对照与标量 SAT 交替先后。旧 SI 的候选和新网格的三轴包围盒通过数口径不同。 */
export function* compareVoxels(vms: Instances, plan: SolverOptions): Generator<Progress, Progress> {
  const { count, warm, steps, probes } = plan
  const old = create(vms[0], count)
  const matrix = create(vms[1], count, true)
  const scalar = create(vms[2], count, false)
  let done = 0
  for (const arm of [old, matrix, scalar]) {
    while (arm.scene.step < warm) {
      const before = arm.scene.step
      done += arm.scene.march(warm, 90) - before
      yield { stage: `同步初态 ${done}/${warm * 3}`, done }
    }
    if (arm !== old) {
      compareWorlds(old.scene, arm.scene)
    }
    arm.kernel.setSequential(1)
  }
  const baseline = old.scene.save()
  const output = new Float32Array(count * 7)
  const probe = floorProbe(scalar)
  let scans = 0
  let fallbacks = 0
  let special = 0
  let peak = 0
  let matrixTests = 0
  let reuse = 0
  let siFallback = 0
  let repairs = 0
  let activeSteps = 0
  for (let i = 0; i < steps; i++) {
    if (i < probes) {
      probe.sample()
      yield { stage: `独立下限现场 ${i + 1}/${probes}`, done: ++done }
    }
    if (i % 2 === 0) {
      old.sample(output)
    }
    const first = i % 2 === 0 ? matrix : scalar
    const second = i % 2 === 0 ? scalar : matrix
    const a = first.sample(output)
    const b = second.sample(output)
    if (i % 2) {
      old.sample(output)
    }
    verifySAT(matrix, scalar, a, b)
    const stats = matrix.stats
    if (stats[9]! + stats[14]! === 3 && stats[13]! > 0 && stats[10] === 0 && stats[0] === 1) {
      activeSteps++
    }
    repairs += stats[5]!
    scans += stats[9]!
    fallbacks += stats[10]!
    special += stats[11]!
    peak = Math.max(peak, stats[12]! * 2)
    matrixTests += stats[13]!
    reuse += stats[14]!
    siFallback += stats[1]! + stats[2]! + stats[8]!
    done += 3
    yield { stage: `整步与 SAT 复核 ${i + 1}/${steps}`, done }
  }
  const words = matrix.scene.poseWords
  const digest = poseCheck(new Float32Array(words.buffer, words.byteOffset, words.length))
  const energy = kinetic(matrix.scene, count)
  const depth = audit(matrix.kernel)
  const previous = audit(old.kernel)
  old.scene.restore(baseline)
  old.kernel.setSequential(0)
  for (let i = 0; i < steps; i++) {
    old.scene.sample(false, output)
    yield { stage: `精确末态复核 ${i + 1}/${steps}`, done: ++done }
  }
  const exact = kinetic(old.scene, count)
  const standard = audit(old.kernel)
  const drift = 100 * (energy / exact - 1)
  const quality = Math.abs(drift) < 5 && depth.p99 < 0.01 && depth.peak < 0.05
  const valid = probe.complete && activeSteps === steps && old.steps === steps
  const full = solverOptions(false)
  const mean = (value: number) => (value / steps).toFixed(2)
  const goal = valid && quality && warm === full.warm && steps === full.steps && count === full.count
    ? matrix.row.times.reduce((a, b) => a + b) / steps < 80 ? '低于 80 ms/步' : '未低于 80 ms/步'
    : '不判定性能目标'
  const comparison = valid && quality
    ? `P20-3 → P20-6 · ${paired(old.row.times, matrix.row.times, -1)}\n先旧版 ${paired(old.row.times, matrix.row.times, 0)}\n先新版 ${paired(old.row.times, matrix.row.times, 1)}\n同网格标量 → 矩阵 · ${paired(scalar.row.times, matrix.row.times, -1)}`
    : '覆盖不足、回退或末态未过，不报告加速比'
  const line = `网格 SI ${activeSteps}/${steps} 步 · 网格回退 ${fallbacks} · SI 回退 ${siFallback}
${goal} · 末态检查${quality ? '通过' : '未通过'}
${comparison}
旧版 ${describe(old.row)}
网格 ${describe(matrix.row)}
旧版统计扫掠候选，网格统计三轴粗筛通过数，仅接触数可对照。

标量与矩阵逐步 f64、位姿及接触一致 · 摘要 ${digest}
每步建格 ${mean(scans)} · 复用 ${mean(reuse)} · 补检命中 ${mean(repairs)} · 矩阵检测 ${mean(matrixTests)}
每次建格单列 ${scans ? (special / scans).toFixed(2) : '无'} 体 · 候选流峰值 ${peak} B · 3 实例 × ${matrix.kernel.memory.buffer.byteLength / 1024} KiB（不含快照）

${probe.result()}

末态动能 · 精确 ${exact.toFixed(3)} / 网格 ${energy.toFixed(3)} · 相对差 ${drift.toFixed(3)}%
精确 ${standard.text}
旧版 ${previous.text}
网格 ${depth.text}`
  return { stage: !valid ? '已结束 · 覆盖不足' : quality ? '对照完成 · SAT 复核通过' : '末态检查未通过', done: done + 1, line }
}
