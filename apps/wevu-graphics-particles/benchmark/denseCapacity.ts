import type { DenseTrial } from './denseEndurance'
import { meetsRealtime } from './denseEndurance.ts'

/** 只统计完成一次求解并提交该快照的帧。短测只验链路，不能得出设备容量。 */
export function capacityTrial(count: number, short: boolean, passed: number[]): DenseTrial {
  const warm = short ? 6 : 60
  const size = short ? 12 : 120
  const gaps = new Uint32Array(size)
  const trip = new Uint32Array(size)
  let step = 0
  let start = 0
  let last = 0
  let cost = 0
  let contacts = 0
  let slow = 0
  let compressed = 0
  return (now, frame, rtt) => {
    if (frame.step !== ++step || now < last || (now - last > 15000 && last !== 0) || frame.cost < 0 || !frame.timing || rtt < 0) {
      throw new Error('联合采样中断或时钟异常')
    }
    const gap = now - last
    last = now
    if (step <= warm) {
      start = now
      return
    }
    const i = step - warm - 1
    gaps[i] = gap
    trip[i] = rtt
    cost += frame.cost
    contacts += frame.contacts
    slow += Number(gap > 1000 / 30)
    compressed += Number(!!frame.delta)
    if (i + 1 !== size) {
      return
    }
    if (!contacts || now <= start) {
      throw new Error('联合采样没有有效接触或耗时')
    }
    gaps.sort()
    trip.sort()
    const hz = 1000 * size / (now - start)
    const p95 = Math.ceil(size * 0.95) - 1
    const p99 = Math.ceil(size * 0.99) - 1
    if (!short && meetsRealtime(hz, gaps[p99]!, slow / size)) {
      passed.push(count)
    }
    return `${count} 体 · ${hz.toFixed(2)} Hz · 帧 P95/P99 ${gaps[p95]}/${gaps[p99]} · 慢 ${slow}/${size}
Worker ${(cost / size).toFixed(2)} · 往返 P95 ${trip[p95]} · 接触 ${(contacts / size).toFixed(1)} · 差分 ${compressed}/${size}`
  }
}
