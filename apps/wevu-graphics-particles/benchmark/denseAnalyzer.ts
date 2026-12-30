import type { DenseStepTimings } from '@wevu/pixijs/physics-wasm'
import type { ContactHotspot3D } from '@wevu/pixijs/studio/simulation'
import type { Incident } from './denseArchive.ts'
import { createContactHeat3D } from '@wevu/pixijs/studio/simulation'
import { keyInterval } from './denseArchive.ts'

export interface WorkerProfile extends DenseStepTimings {
  input: number
  diagnostics: number
  bytes: number
  wasm: number
  snapshots: number
  age: number
  hotId: number
  hotHits: number
  heat?: { bodies: ContactHotspot3D[], zone: string }
}

/** 工作台按场地深度分区；中文报告留在页面，统计口径与公开 API 相同。 */
export function denseHeat(count: number) {
  const meter = createContactHeat3D({ count, min: 0, max: count / 100 })
  return {
    bytes: meter.bytes,
    collect(source: Uint16Array, pose: Float32Array, frame: WorkerProfile) {
      const result = meter.collect(source, pose)
      frame.hotId = meter.hotId
      frame.hotHits = meter.hotHits
      if (result) {
        const { bodies, zone } = result
        frame.heat = { bodies, zone: zone ? `Z ${zone.min}–${zone.max} · ${zone.hits} 次接触` : '无接触' }
      }
    },
  }
}

const labels = {
  input: '输入',
  integrate: '积分',
  solve: '碰撞求解',
  pack: '打包',
  diagnostics: '调试录制',
  transport: '通信排队',
  upload: '同步上传',
  submit: '绘制提交',
}
const stages = Object.keys(labels) as (keyof typeof labels)[]
const mib = 1024 * 1024
const round = (n: number) => Math.round(n * 100) / 100

export function incidentText(sample: Incident) {
  const main = sample.upload + sample.submit
  const peak = Math.max(sample.gap, sample.roundTrip, main)
  const reason = peak === sample.gap ? '帧间隔' : peak === sample.roundTrip ? '线程往返' : '上传与提交'
  return `第 ${sample.step} 步 · ${reason} ${peak} ms · 阈值 ${sample.threshold} ms`
}

export function emptyAnalysis() {
  return {
    stages: [] as { id: keyof typeof labels, name: string, mean: number, max: number }[],
    bodies: [] as ContactHotspot3D[],
    zone: '累计 30 步后显示',
    bars: [] as { slot: number, height: number }[],
    bytes: 0,
    peak: 0,
    wasm: 0,
    snapshots: 0,
    candidates: 0,
    contacts: 0,
    gap: 0,
    step: 0,
    age: 0,
    steps: 0,
  }
}

/** 固定步号对照，不按时间截窗。跳步、重复步或手动回放时不报告混合样本。 */
function comparison(report: (summary: string) => void) {
  const warm = 60
  const size = 120
  const rtt = new Float64Array(size)
  let previous = 0
  let start = 0
  let solve = 0
  let transport = 0
  let total = 0
  let physics = 0
  let contacts = 0
  let candidates = 0
  let bytes = 0
  return (now: number, frame: Observation, timing: WorkerProfile, roundTrip: number, queue: number, wireBytes: number) => {
    if (frame.step !== ++previous) {
      report('对照已中断，请重新进入并保持连续运行')
      return true
    }
    if (frame.step <= warm) {
      start = now
      return false
    }
    const i = frame.step - warm
    rtt[i - 1] = roundTrip
    solve += timing.solve
    transport += queue
    total += roundTrip
    physics += frame.cost
    contacts += frame.contacts
    candidates += frame.candidates
    bytes += wireBytes
    if (i < size) {
      return false
    }
    const mean = (n: number) => (n / size).toFixed(3)
    const p95 = rtt.sort()[Math.ceil(0.95 * size) - 1]
    report(`第 ${warm + 1}–${frame.step} 步 · ${(size * 1000 / (now - start)).toFixed(2)} Hz
碰撞 ${mean(solve)} · Worker ${mean(physics)} · 通信排队 ${mean(transport)} · 往返 ${mean(total)} ms/步 · 往返 P95 ${p95} ms
候选 ${candidates} · 接触 ${contacts} · 二进制 ${Math.round(bytes / size)} B/步`)
    return true
  }
}

interface Observation { step: number, candidates: number, contacts: number, cost: number }

/** Worker 与页面时钟不相减。通信残差用页面往返减 Worker 内部同一时钟测得的耗时。 */
export function denseAnalyzer(publish: (view: ReturnType<typeof emptyAnalysis>) => void) {
  const sum = new Float64Array(stages.length)
  const high = new Float64Array(stages.length)
  const history: number[] = []
  let trial: ReturnType<typeof comparison> | undefined
  let enabled = false
  let threshold = 0
  let pending: Incident | undefined
  let nextUpdate = 0
  let steps = 0
  let candidates = 0
  let contacts = 0
  let maxGap = 0
  let peak = 0
  let heat: WorkerProfile['heat']
  function resetWindow() {
    steps = candidates = contacts = maxGap = 0
    sum.fill(0)
    high.fill(0)
  }
  return {
    get enabled() { return enabled },
    get threshold() { return threshold },
    enable(value: boolean, compare?: (report: string) => void) {
      trial = value && compare ? comparison(compare) : undefined
      enabled = value
      pending = heat = undefined
      threshold = nextUpdate = peak = 0
      history.length = 0
      resetWindow()
      publish(emptyAnalysis())
    },
    arm(ms: number) {
      threshold = ms
      pending = undefined
    },
    take() {
      const trigger = pending
      pending = undefined
      if (trigger) {
        threshold = 0
      }
      return trigger
    },
    observe(now: number, frame: Observation, sample: WorkerProfile, gap: number, roundTrip: number, upload: number, submit: number, wireBytes = 0) {
      const transport = Math.max(0, roundTrip - frame.cost)
      if (trial?.(now, frame, sample, roundTrip, transport, wireBytes)) {
        trial = undefined
      }
      for (let i = 0; i < stages.length; i++) {
        const key = stages[i]!
        const duration = key === 'upload' ? upload : key === 'submit' ? submit : key === 'transport' ? transport : sample[key]
        sum[i] = sum[i]! + duration
        high[i] = Math.max(high[i]!, duration)
      }
      steps++
      candidates += frame.candidates
      contacts += frame.contacts
      maxGap = Math.max(maxGap, gap)
      peak = Math.max(peak, sample.bytes)
      if (sample.heat) {
        heat = sample.heat
      }
      if (threshold && !pending && sample.age >= keyInterval && Math.max(gap, roundTrip, upload + submit) > threshold) {
        pending = {
          step: frame.step,
          threshold,
          gap,
          roundTrip,
          input: sample.input,
          integrate: sample.integrate,
          solve: sample.solve,
          pack: sample.pack,
          diagnostics: sample.diagnostics,
          transport,
          upload,
          submit,
          hotId: sample.hotId,
          hotHits: sample.hotHits,
          candidates: frame.candidates,
          bytes: sample.bytes,
        }
      }
      if (now < nextUpdate) {
        return
      }
      if (history.length === 30) {
        history.shift()
      }
      history.push(sample.bytes)
      publish({
        stages: stages.map((id, i) => ({ id, name: labels[id], mean: round(sum[i]! / steps), max: high[i]! })),
        bodies: heat?.bodies ?? [],
        zone: heat?.zone ?? '累计 30 步后显示',
        bars: history.map((n, slot) => ({ slot, height: Math.round(100 * n / peak) })),
        bytes: round(sample.bytes / mib),
        peak: round(peak / mib),
        wasm: round(sample.wasm / mib),
        snapshots: round(sample.snapshots / mib),
        candidates: Math.round(candidates / steps),
        contacts: Math.round(contacts / steps),
        gap: maxGap,
        step: frame.step,
        age: sample.age,
        steps,
      })
      nextUpdate = now + 500
      resetWindow()
    },
  }
}
