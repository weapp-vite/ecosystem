import type { Frozen } from './denseDiagnostic'
import { poseCheck } from './denseArchive.ts'
import { fixedWorld } from './denseDiagnostic.ts'

export const profileCounts = [1000, 2000, 5000, 10000]
export type Operation = 'fused' | 'split' | 'empty' | 'pose'
export type Command = { op: 'init', count: number } | { op: 'warm', target: number } | { op: 'reset' | Operation }
export type Request = Command & { id: number }
type Sample = ReturnType<ReturnType<typeof fixedWorld>['sample']>
export interface Reply {
  id: number
  step?: number
  sample?: Sample
  data?: ArrayBuffer
  error?: string
}
export interface Received extends Reply {
  rtt: number
}

/** 每端只构建一个世界。快照不跨实例，恢复和预热在计时区间外。 */
export function profileWorld(instance: { exports: unknown }, count: number) {
  if (!profileCounts.includes(count)) {
    throw new RangeError('诊断刚体数量无效')
  }
  const scene = fixedWorld(instance, count)
  const buffers = [new Float32Array(count * 7), new Float32Array(count * 7)]
  let snapshot: Frozen | undefined
  return {
    warm(target: number) {
      const step = scene.march(target, 12)
      if (step === target) {
        snapshot = scene.save()
        // march 已预热分段调用。额外预热单调用并填充回包对照数据。
        scene.sample(false, buffers[0]!)
        scene.restore(snapshot)
      }
      return step
    },
    reset() {
      if (!snapshot) {
        throw new Error('快照未就绪')
      }
      scene.restore(snapshot)
      return scene.step
    },
    run(op: Operation, id: number): Reply {
      if (op === 'empty' || op === 'pose') {
        return op === 'empty' ? { id } : { id, data: buffers[0]!.buffer }
      }
      const output = buffers[scene.step % 2]!
      const sample = scene.sample(op === 'split', output)
      return { id, sample, data: output.buffer }
    },
  }
}

/** 回包和本地复用的双缓冲仅在首尾保留副本，摘要在整组测量结束后计算。 */
export function sampleSeries(count: number, warm: number, steps: number, split: boolean) {
  const rows: Sample[] = []
  const rtt: number[] = []
  let first: ArrayBuffer | undefined
  let last: ArrayBuffer | undefined
  return {
    add(reply: Received, local = false) {
      const { sample, data } = reply
      if (!sample || sample.step !== warm + rows.length + 1 || rows.length >= steps || data?.byteLength !== count * 28) {
        throw new Error('诊断步号或位姿长度不一致')
      }
      const { total, kernel, force, check, copy, integrate, solve, pack, candidates, contacts, started, ended } = sample
      if (total !== ended - started || total !== kernel + force + check + copy
        || !(kernel >= 0 && force >= 0 && check >= 0 && copy >= 0 && Number.isFinite(total))
        || !(candidates >= contacts && contacts > 0) || !Number.isSafeInteger(candidates) || !Number.isSafeInteger(contacts)
        || (rows.length && started < rows[rows.length - 1]!.ended)
        || (split ? !(integrate! >= 0 && solve! >= 0 && pack! >= 0 && integrate! + solve! + pack! <= kernel) : solve !== undefined)) {
        throw new Error('计时、碰撞或内核路径异常')
      }
      if (!rows.length) {
        first = local ? data.slice(0) : data
      }
      if (rows.length === steps - 1) {
        last = data
      }
      rows.push(sample)
      if (!local) {
        rtt.push(reply.rtt)
      }
    },
    finish() {
      if (!first || !last || rows.length !== steps) {
        throw new Error('样本不完整')
      }
      const digest = (bytes: ArrayBuffer) => {
        const pose = new Float32Array(bytes)
        if (!pose.every(Number.isFinite)) {
          throw new Error('非有限位姿')
        }
        return poseCheck(pose)
      }
      const firstPose = digest(first)
      const lastPose = digest(last)
      const stamp = `${firstPose}/${lastPose} · ${rows.map(r => `${r.candidates}/${r.contacts}`).join(',')}`
      const mean = (get: (row: Sample) => number) => rows.reduce((a, r) => a + get(r), 0) / steps
      const kernel = mean(r => r.kernel)
      const total = mean(r => r.total)
      const sorted = rows.map(r => r.total).sort((a, b) => a - b)
      const fixed = (value: number) => value.toFixed(2)
      const percentile = (p: number) => sorted[Math.ceil(p * steps) - 1]!
      const text = [
        `耗时 ${fixed(total)} · P50/P95 ${percentile(0.5)}/${percentile(0.95)} · 内核 ${kernel > 0 ? fixed(kernel) : '低于时钟分辨率'}`,
        `施力 ${fixed(mean(r => r.force))} · 抽检 ${fixed(mean(r => r.check))} · 位姿复制 ${fixed(mean(r => r.copy))}`,
      ]
      if (split) {
        const integrate = mean(r => r.integrate!)
        const solve = mean(r => r.solve!)
        const pack = mean(r => r.pack!)
        const overhead = mean(r => r.kernel - r.integrate! - r.solve! - r.pack!)
        text.push(`积分 ${fixed(integrate)} · 碰撞求解 ${fixed(solve)} · 位姿生成 ${fixed(pack)} · 调用余项 ${fixed(overhead)}`)
      }
      if (rtt.length) {
        const roundTrip = rtt.reduce((a, b) => a + b, 0) / steps
        const idle = (rows[steps - 1]!.ended - rows[0]!.started - rows.reduce((n, r) => n + r.total, 0)) / (steps - 1)
        text.push(`往返 ${fixed(roundTrip)} · 往返余量 ${fixed(roundTrip - total)} · Worker 步间空窗 ${fixed(idle)}`)
      }
      return { stamp, kernel, total, text: text.join('\n'), firstPose, lastPose, candidates: mean(r => r.candidates), contacts: mean(r => r.contacts) }
    },
  }
}
