import type { Phases } from './denseDiagnostic'
import { poseCheck } from './denseArchive.ts'
import { fixedWorld, phaseCosts } from './denseDiagnostic.ts'

export interface SolverOptions { count: number, warm: number, steps: number, probes: number }
export interface Progress { stage: string, done: number, line?: string }
interface Kernel { exports: unknown }
export type Instances = [Kernel, Kernel, Kernel]
type World = ReturnType<typeof fixedWorld>
type Step = ReturnType<World['sample']>

export function solverOptions(short: boolean): SolverOptions {
  return { count: 10000, warm: short ? 6 : 60, steps: short ? 4 : 20, probes: short ? 2 : 4 }
}

export function equalWords(a: Uint32Array, b: Uint32Array, label: string) {
  if (a.length !== b.length) {
    throw new Error(`${label}长度不同`)
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      throw new Error(`${label}第 ${i} 个字不一致`)
    }
  }
}

/** 按位核对每个 f64 槽，不能只依赖 f32 位姿或摘要。 */
export function compareWorlds(reference: World, other: World) {
  if (reference.step !== other.step) {
    throw new Error('物理步号不一致')
  }
  equalWords(reference.stateWords, other.stateWords, `步 ${reference.step} 刚体`)
  equalWords(reference.poseWords, other.poseWords, `步 ${reference.step} 位姿`)
}

const fmt = (n: number) => n.toFixed(2)
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length
const stageLabels = ['主轴排序', '建格', '扫描等余项', '盒 SAT', '盒流形', '球相关', '冲量与位置修正']

/** 先逐样本相减，再聚合；索引含排序，故建格取差，余项包含遍历、回写和探针开销。 */
export function solverBreakdown(samples: Phases[][]) {
  const totals = new Float64Array(stageLabels.length)
  const lines = []
  let total = 0
  let negative = 0
  for (let pass = 0; pass < 4; pass++) {
    const costs = new Float64Array(stageLabels.length)
    const counts = new Float64Array(12)
    let n = 0
    let elapsed = 0
    for (const rows of samples) {
      const base = rows[0]!.rounds[pass]
      if (!base) {
        continue
      }
      const [ms, index, sat, face, sphere, response, other] = phaseCosts(rows, pass)
      const sort = rows[1]!.rounds[pass]!.sort
      const values = [sort, index! - sort, other!, sat!, face!, sphere!, response!]
      if (values.some(value => !Number.isFinite(value))) {
        throw new Error('非有限差分')
      }
      for (const [i, value] of values.entries()) {
        costs[i] = costs[i]! + value
        totals[i] = totals[i]! + value
        if (value < 0) {
          negative++
        }
      }
      for (const [i, value] of base.counts.entries()) {
        counts[i] = counts[i]! + value
      }
      elapsed += ms!
      total += ms!
      n++
    }
    if (n === 0) {
      break
    }
    const series = Array.from(costs, v => fmt(v / n)).join(' / ')
    const work = [6, 7, 8, 1, 2, 3, 4, 9, 10, 11, 5].map(i => Math.round(counts[i]! / n)).join(' / ')
    lines.push(`R${pass + 1} × ${n} · 整轮 ${fmt(elapsed / n)} ms\n${series}\n${work}`)
  }
  if (!lines.length || !(total > 0)) {
    throw new Error('没有有效整轮样本')
  }
  const aggregate = stageLabels.map((name, i) => `${name} ${fmt(totals[i]! / samples.length)}`)
  return `探针求解均值 ${fmt(total / samples.length)} ms/步（非普通内核）\n${aggregate.join(' · ')}\n负差分 ${negative} 项，保留计时噪声\n\n各轮 ms：${stageLabels.join(' / ')}\n计数均值：掩码字 / 位候选 / 粗筛通过 / 窄相 / 盒对 / 盒命中 / 接触 / 接触点 / 穿透 / 有效响应 / 重扫\n${lines.join('\n\n')}`
}

export function paired(base: number[], ordered: number[], parity: number) {
  const pick = (values: number[]) => mean(parity < 0 ? values : values.filter((_, i) => i % 2 === parity))
  const a = pick(base)
  const b = pick(ordered)
  return `${fmt(a)} → ${fmt(b)} ms · ${a && b ? `耗时变化 ${((b / a - 1) * 100).toFixed(1)}%` : '时钟精度不足'}`
}

function sameStats(a: Step, b: Step) {
  if (a.candidates !== b.candidates || a.contacts !== b.contacts || !(a.candidates >= a.contacts && a.contacts > 0)) {
    throw new Error(`第 ${a.step} 步候选或接触不一致`)
  }
}

/** 每个 yield 都交还 Worker 事件循环；快照只在所属实例内恢复。 */
export function* solveComparison(instances: Instances, options: SolverOptions): Generator<Progress, Progress> {
  const { count, warm, steps, probes } = options
  const [original, variant, instrumented] = instances
  const normal = fixedWorld(original, count)
  const ordered = fixedWorld(variant, count)
  const probe = fixedWorld(instrumented, count)
  const worlds = [normal, ordered, probe]
  const labels = ['普通内核', '顺序布局', '分轮探针']
  for (const [i, scene] of worlds.entries()) {
    while (scene.step < warm) {
      const at = scene.march(warm, 90)
      yield { stage: `预热${labels[i]} ${at}/${warm}`, done: i * warm + at }
    }
    if (i) {
      compareWorlds(normal, scene)
    }
  }
  const buffer = new Float32Array(count * 7)
  const baseline: number[] = []
  const candidate: number[] = []
  const details: Phases[][] = []
  const ids = [0, 1, 2, 3, 4, 5, 6]
  const first = warm + 1
  let firstPose = 0
  let candidates = 0
  let contacts = 0
  let done = warm * 3
  for (let i = 0; i < steps; i++) {
    const a = i % 2 ? ordered : normal
    const b = i % 2 ? normal : ordered
    const left = a.sample(false, buffer)
    const right = b.sample(false, buffer)
    sameStats(left, right)
    compareWorlds(normal, ordered)
    baseline.push(i % 2 ? right.kernel : left.kernel)
    candidate.push(i % 2 ? left.kernel : right.kernel)
    candidates += left.candidates
    contacts += left.contacts
    if (i === 0) {
      firstPose = poseCheck(buffer)
    }
    done += 2
    yield { stage: `同输入 A/B ${i + 1}/${steps}`, done }
    if (i < probes) {
      const source = probe.save()
      const rows: Phases[] = []
      const expected = `${left.candidates}/${left.contacts}/${poseCheck(buffer)}`
      for (const mode of ids) {
        const row = probe.profile(source, mode, true)
        if (row.stamp !== expected) {
          throw new Error(`第 ${left.step} 步探针 ${mode} 输出不一致`)
        }
        compareWorlds(normal, probe)
        rows[mode] = row
        yield { stage: `第 ${left.step} 步 · 探针 ${mode}`, done: ++done }
      }
      phaseCosts(rows)
      details.push(rows)
      ids.reverse()
    }
  }
  const line = `第 ${first}–${warm + steps} 步 · 位姿摘要 ${firstPose}/${poseCheck(buffer)}\n候选/接触均值 ${fmt(candidates / steps)}/${fmt(contacts / steps)} · f64 状态与位姿逐位一致\n普通 → 顺序布局 · 单调用内核，含积分和位姿生成\n全部 ${paired(baseline, candidate, -1)}\n先普通 ${paired(baseline, candidate, 0)}\n先布局 ${paired(baseline, candidate, 1)}\n\n第 ${first}–${warm + probes} 步 · ${probes} 次独立快照\n${solverBreakdown(details)}`
  return { stage: '诊断完成 · 输出一致', done: done + 1, line }
}
