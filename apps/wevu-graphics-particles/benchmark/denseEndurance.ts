import type { WorkerProfile } from './denseAnalyzer'
import { poseCheck } from './denseArchive.ts'

interface Snapshot {
  step: number
  cost: number
  contacts: number
  candidates: number
  timing?: WorkerProfile
  data: ArrayBuffer
  delta?: boolean
}

export interface DenseSummary {
  hz: number
  worker: number
  minHz: number
  worstP99: number
  worstSlow: number
  /** 短测只有观测值，不给出耐久结论。 */
  passed?: boolean
}

export function meetsRealtime(hz: number, p99: number, slow: number) {
  return hz >= 59 && p99 < 20 && slow < 0.001
}

export interface DenseTrial {
  (now: number, frame: Snapshot, rtt: number, submit: number, requested?: number, readyWait?: number, drawStart?: number): string | undefined
  verify?: (frame: Snapshot, pose: Float32Array) => void
  /** 实时模式可缓冲短时抖动；容量同时覆盖在途和已返回的未提交快照。 */
  capacity?: number
  /** 只有无交互的纯位姿压测可以预取。 */
  prefetch?: (requested: number, received: number) => boolean
  summary?: DenseSummary
}

/** 只在双路径短测预热时校验，读取解码后实际提交的流，不留存可复用的缓冲。 */
export function compareWarmup() {
  const steps = [1, 6, 12]
  const reference: string[] = []
  let matched = 0
  function sample(frame: Snapshot, pose: Float32Array) {
    return `${pose.length}/${frame.candidates}/${frame.contacts}/${poseCheck(pose)}`
  }
  return {
    baseline(frame: Snapshot, pose: Float32Array) {
      if (frame.step === steps[reference.length]) {
        reference.push(sample(frame, pose))
      }
    },
    prefetch(frame: Snapshot, pose: Float32Array) {
      if (frame.step === steps[matched]) {
        if (reference[matched] !== sample(frame, pose)) {
          throw new Error(`第 ${frame.step} 步物理快照不一致，不能对照`)
        }
        matched++
      }
    },
    report() {
      return matched === steps.length ? `第 ${steps.join('、')} 步位姿摘要、候选和接触一致。` : undefined
    },
  }
}

const poseStep = { type: 'step' }
const profileStep = { type: 'step', debug: true, analysis: 0 }
const deltaStep = { ...profileStep, delta: true }

/** 纯位姿不传 analysis，复用 Worker 的普通单步入口，不触发分段求解、探针、热区或差分扫描。 */
export function trialStep(trial: DenseTrial, delta = false) {
  return trial.prefetch ? poseStep : delta ? deltaStep : profileStep
}

export function distribution() {
  const bins = new Map<number, number>()
  let sum = 0
  let max = 0
  return {
    add(ms: number) {
      bins.set(ms, (bins.get(ms) ?? 0) + 1)
      sum += ms
      max = Math.max(max, ms)
    },
    summary(count: number) {
      const ordered = [...bins].sort(([a], [b]) => a - b)
      function percentile(p: number) {
        let rank = Math.ceil(count * p)
        for (const [ms, n] of ordered) {
          rank -= n
          if (rank <= 0) {
            return ms
          }
        }
        throw new Error('采样计数异常')
      }
      return { mean: sum / count, p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99), max }
    },
  }
}

function windowStats() {
  return {
    gap: distribution(),
    stepCost: distribution(),
    rtt: distribution(),
    residual: distribution(),
    steps: 0,
    slow: 0,
    worker: 0,
    overBudget: 0,
    missed: 0,
    readyInTime: 0,
    readyWait: 0,
    longest: { gap: -1, step: 0, worker: 0, rtt: 0, wait: 0, submit: 0 },
    solve: 0,
    submit: 0,
    candidates: 0,
    contacts: 0,
    bytes: 0,
    delta: 0,
    buffers: 0,
  }
}

function summarize(w: ReturnType<typeof windowStats>, elapsed: number, lean: boolean) {
  if (!w.contacts || !w.candidates) {
    throw new Error('采样段无有效碰撞')
  }
  const n = w.steps
  const gap = w.gap.summary(n)
  const costs = w.stepCost.summary(n)
  const rtt = w.rtt.summary(n)
  const residual = w.residual.summary(n)
  const hz = n * 1000 / elapsed
  const peak = w.longest
  const mean = (sum: number) => (sum / n).toFixed(2)
  return {
    hz,
    frameP99: gap.p99,
    slow: w.slow / n,
    worker: w.worker / n,
    transport: residual.mean,
    p95: rtt.p95,
    text: `${hz.toFixed(2)} Hz · ${n} 步 / ${elapsed} ms · 慢帧 ${w.slow} (${(100 * w.slow / n).toFixed(2)}%)
帧间隔 ${gap.p50}/${gap.p95}/${gap.p99}/${gap.max} · 往返 ${rtt.p50}/${rtt.p95}/${rtt.p99}/${rtt.max}
均值：往返 ${rtt.mean.toFixed(2)} · 往返余量 ${residual.mean.toFixed(2)} (P95/P99 ${residual.p95}/${residual.p99}) · Worker ${mean(w.worker)}${lean ? ' (整步，不拆分)' : ` (求解 ${mean(w.solve)})`} · 页面提交 ${mean(w.submit)}
Worker P50/P95/P99/峰值 ${costs.p50}/${costs.p95}/${costs.p99}/${costs.max} ms
Worker 超 16.67 ms ${w.overBudget}/${n} · 收包等绘制均值 ${mean(w.readyWait)} ms
间隔 ≥20 ms ${w.missed} 帧 · 预算内已收包 ${w.readyInTime} · 预算后收包 ${w.missed - w.readyInTime}
最长帧 #${peak.step} · 间隔 ${peak.gap} · Worker ${peak.worker} · 往返 ${peak.rtt} · 等绘制 ${peak.wait} · 提交 ${peak.submit}
候选 ${mean(w.candidates)} · 接触 ${mean(w.contacts)} · ${lean ? '原始位姿' : `差分 ${w.delta}/${n}`} · ${Math.round(w.bytes / n)} B/步${lean ? '' : ` · 缓冲峰值 ${Math.ceil(w.buffers / 1024)} KiB`}`,
  }
}

/** 只计新快照完成 WebGL 提交的时刻，不把空转的 RAF 或重复画面算作新帧。 */
export function denseEndurance(short: boolean, progress: (seconds: number, report?: string) => void, mode: 'profile' | 'single' | 'pipeline' | 'steady' = 'profile'): DenseTrial {
  const lean = mode !== 'profile'
  const warm = short ? 12 : 60
  const span = short ? 600 : 60000
  let index = 0
  let part = 0
  let slow = 0
  let maxGap = 0
  let minHz = Infinity
  let over = 0
  let streak = 0
  let longest = 0
  let worstP99 = 0
  let worstSlow = 0
  let worker = 0
  let transport = 0
  let previous = 0
  let start = 0
  let from = 0
  let nextUpdate = 0
  let window = windowStats()
  let first: ReturnType<typeof summarize> | undefined
  let report = ''
  let draining = false
  const trial: DenseTrial = (now, frame, rtt, submit, requested = frame.step, readyWait = 0, drawStart = now - submit) => {
    if (part === 5 || frame.step !== index + 1 || !Number.isFinite(now) || now < previous
      || !Number.isFinite(frame.cost) || frame.cost < 0 || !(rtt >= 0 && rtt <= 15000)
      || !Number.isSafeInteger(frame.contacts) || frame.contacts < 0
      || !Number.isSafeInteger(frame.candidates) || frame.candidates < frame.contacts
      || !Number.isFinite(readyWait) || readyWait < 0
      || !Number.isFinite(submit) || submit < 0 || (lean ? !!frame.timing || frame.delta : !frame.timing)) {
      throw new Error('步号不连续、时钟异常或 Worker 计时模式不符')
    }
    const gap = now - previous
    if (index && gap > 15000) {
      throw new Error('连续 15 秒没有新画面')
    }
    previous = now
    if (++index <= warm) {
      if (index === warm) {
        trial.verify = undefined
      }
      start = from = now
      return
    }
    maxGap = Math.max(maxGap, gap)
    // 以同一帧的收包时刻区分供给不足和页面晚提交，不改变分位数或慢帧标准。
    if (gap >= 20) {
      window.missed++
      if (drawStart - readyWait <= now - gap + 1000 / 60) {
        window.readyInTime++
      }
    }
    window.gap.add(gap)
    window.stepCost.add(frame.cost)
    window.rtt.add(rtt)
    window.residual.add(Math.max(0, rtt - frame.cost))
    window.steps++
    if (gap > 1000 / 30) {
      window.slow++
      slow++
    }
    window.worker += frame.cost
    if (frame.cost > 1000 / 60) {
      window.overBudget++
      over++
      longest = Math.max(longest, ++streak)
    }
    else {
      streak = 0
    }
    window.readyWait += readyWait
    const peak = window.longest
    if (gap > peak.gap) {
      peak.step = frame.step
      peak.gap = gap
      peak.worker = frame.cost
      peak.rtt = rtt
      peak.wait = readyWait
      peak.submit = submit
    }
    if (frame.timing) {
      window.solve += frame.timing.solve
      window.buffers = Math.max(window.buffers, frame.timing.bytes)
    }
    window.submit += submit
    window.candidates += frame.candidates
    window.contacts += frame.contacts
    window.bytes += frame.data.byteLength
    window.delta += frame.delta ? 1 : 0
    const elapsed = now - start
    if (now - from >= span) {
      // 已发出的最后一步也必须提交；按实际结束时刻结算，不把尾部时间截成整分钟。
      if (part === 4) {
        draining = true
        if (requested > index) {
          return
        }
      }
      const row = summarize(window, now - from, lean)
      minHz = Math.min(minHz, row.hz)
      worstP99 = Math.max(worstP99, row.frameP99)
      worstSlow = Math.max(worstSlow, row.slow)
      worker += window.worker
      transport += row.transport * window.steps
      first ??= row
      part++
      report += `${part === 1 ? '' : '\n\n'}第 ${part} 段 · ${row.text}`
      if (part === 5) {
        const frames = index - warm
        const hz = frames * 1000 / elapsed
        const passed = short ? undefined : meetsRealtime(minHz, worstP99, worstSlow)
        trial.summary = { hz, worker: worker / frames, minHz, worstP99, worstSlow, passed }
        const verdict = short ? '短测不判耐久' : passed ? '五段实时达标' : '未达到连续实时要求'
        return `采样 ${elapsed} ms · ${frames} 次提交 · 全程 ${hz.toFixed(2)} Hz
${verdict} · 最低 ${minHz.toFixed(2)} Hz · 最差段 P99 ${worstP99} ms · 最高段慢帧率 ${(100 * worstSlow).toFixed(3)}%
全程每步：Worker 整步 ${trial.summary.worker.toFixed(2)} ms · 往返余量 ${(transport / frames).toFixed(2)} ms
Worker 超预算 ${over}/${frames} · 最长连续 ${longest} 步 · 单步平均余量 ${(1000 / 60 - trial.summary.worker).toFixed(2)} ms
慢帧 ${slow} (${(slow * 100 / frames).toFixed(2)}%) · 最长间隔 ${maxGap} ms
末段比首段：${(row.hz - first.hz).toFixed(2)} Hz · Worker ${(row.worker - first.worker).toFixed(2)} ms · 往返 P95 ${row.p95 - first.p95} ms

${report}`
      }
      window = windowStats()
      from = now
      progress(Math.floor(elapsed / 1000), report)
    }
    else if (now >= nextUpdate) {
      nextUpdate = now + 5000
      progress(Math.floor(elapsed / 1000))
    }
  }
  if (lean) {
    // 预热与正式计时之间必须排空。达到末段截止时间后仅收尾，不再启动下一步。
    const limit = mode === 'single' ? 1 : 2
    const capacity = mode === 'steady' ? 4 : 2
    trial.capacity = capacity
    trial.prefetch = (requested, received) => !draining && requested - received < limit
      && requested < index + capacity && (index >= warm || requested < warm)
  }
  return trial
}
