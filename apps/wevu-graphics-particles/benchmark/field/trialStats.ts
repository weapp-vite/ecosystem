import { distribution, meetsRealtime } from '../denseEndurance.ts'

/** 时钟失效不能降级为单项资源错误。 */
export class SamplingClockError extends Error {}

/** 从预热结束的提交时刻起计，首帧着色器编译单独记账。 */
export function graphicsSample(warmup: number, duration: number) {
  const gaps = distribution()
  const work = distribution()
  let start: number | undefined
  let anchor: number | undefined
  let previous = 0
  let frames = 0
  let slow = 0
  let first = 0
  function submitFrame(begin: number, end: number) {
    if (!Number.isFinite(begin) || !Number.isFinite(end) || begin < previous || end < begin || end - (start === undefined ? begin : previous) > 15000) {
      throw new SamplingClockError('绘制时钟异常或超过 15 秒未提交')
    }
    if (start === undefined) {
      start = begin
      first = end - begin
    }
    const gap = end - previous
    previous = end
    if (anchor === undefined) {
      if (end - start >= warmup) {
        anchor = end
      }
      return
    }
    gaps.add(gap)
    work.add(end - begin)
    frames++
    if (gap > 1000 / 30) {
      slow++
    }
    const elapsed = end - anchor
    if (elapsed < duration) {
      return
    }
    const hz = frames * 1000 / elapsed
    const interval = gaps.summary(frames)
    const submit = work.summary(frames)
    return {
      hz,
      realtime: meetsRealtime(hz, interval.p99, slow / frames),
      text: `${frames} 帧 / ${elapsed} ms · ${hz.toFixed(2)} 次/秒 · 慢帧 ${slow} (${(slow * 100 / frames).toFixed(3)}%)
间隔 P50/P95/P99/最长 ${interval.p50}/${interval.p95}/${interval.p99}/${interval.max} ms
首绘 ${first} ms · 采样期提交均值 ${submit.mean.toFixed(2)} ms · 提交 P99 ${submit.p99} ms`,
    }
  }
  return {
    submitFrame,
    elapsed: (now: number) => anchor === undefined ? 0 : now - anchor,
  }
}

/** 每次回收只比较同一时点调用前后的逻辑纹理用量，不把后续帧的降采样算作释放。 */
export function textureCycle(expected: number) {
  let peak = 0
  let reclaimed = 0
  let rounds = 0
  let last = -1
  let recovered = false
  const scales = [0.5, 0.25, 0.5]
  return {
    observe(mode: number, scale: number, bytes: number, budget: number) {
      if (scale !== scales[mode] || !(bytes > 0 && bytes <= budget)) {
        throw new Error(`滤镜实际采样 ${scale}，逻辑纹理 ${bytes}/${budget} B，不符合第 ${mode + 1} 档`)
      }
      peak = Math.max(peak, bytes)
      if (mode !== last) {
        if (mode !== (last + 1) % scales.length) {
          throw new Error('图集预算切换不完整')
        }
        last = mode
        recovered = mode === 2
        if (recovered) {
          rounds++
        }
      }
    },
    pressure(before: number, after: number) {
      if (!(after >= 0 && before > after)) {
        throw new Error('未释放闲置纹理')
      }
      reclaimed = Math.max(reclaimed, before - after)
    },
    finish(resident: number, evictions: number) {
      if (!recovered || rounds !== expected || !reclaimed || resident !== 0) {
        throw new Error(`未完成预算恢复或释放后仍有 ${resident} B 逻辑纹理`)
      }
      return `半幅 → 四分之一 → 半幅 × ${rounds} · 逻辑纹理峰值 ${peak} B · 单次最多回收 ${reclaimed} B · 销毁后 ${resident} B · 淘汰 ${evictions} 页`
    },
  }
}
