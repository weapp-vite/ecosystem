import type { Driver } from './scheduling'

/** 帧率和画质随宿主帧时间戳变化；CPU 始终按本地时钟测量，不能用脚本回放速度代替帧率。 */
export function runEffectMotion(
  driver: Driver,
  draw: (phase: number, previousFrameMs?: number) => void,
  now: () => number,
  finish: (report: string) => void,
  fail: (error: unknown) => void,
) {
  const warm = 16
  const frames = 120
  const gaps = new Float64Array(frames)
  let frame = -warm
  let elapsed = 0
  let lastEnd = 0
  let lastStamp: number | undefined
  let previousGap: number | undefined
  let stamped = 0
  let cpu = 0
  let slow = 0
  let stopped = false
  let cancel: () => void

  function stop() {
    if (!stopped) {
      stopped = true
      cancel()
    }
  }
  function tick(timestamp?: number) {
    if (stopped) {
      return
    }
    try {
      const begin = now()
      // 只减相邻且递增的宿主时间戳。部分基础库不传值，不能混用不同时间原点。
      const stamp = Number.isFinite(timestamp) ? timestamp : undefined
      const interval = stamp !== undefined && lastStamp !== undefined && stamp > lastStamp ? stamp - lastStamp : undefined
      lastStamp = stamp
      // 最后一帧精确回到原图，避免额外补画污染 GL 计数。
      const phase = (frame + 1) % frames
      draw(Math.sin(phase * 2 * Math.PI / frames), interval ?? previousGap)
      if (stopped) {
        return
      }
      const end = now()
      if (!Number.isFinite(begin) || !Number.isFinite(end) || end < begin || (frame > -warm && begin < lastEnd)) {
        throw new Error('采样时钟异常')
      }
      previousGap = frame === -warm ? 0 : end - lastEnd
      lastEnd = end
      if (frame >= 0) {
        const gap = interval ?? previousGap
        if (interval !== undefined) {
          stamped++
        }
        elapsed += gap
        gaps[frame] = gap
        slow += Number(gap > 1000 / 30)
        cpu += end - begin
      }
      if (++frame === frames) {
        stop()
        if (elapsed <= 0) {
          throw new Error('采样时钟没有推进')
        }
        gaps.sort()
        const p = (q: number) => gaps[Math.ceil(q * frames) - 1]!.toFixed(1)
        const clock = stamped === frames ? '帧时钟' : stamped ? '混合时钟' : '本地时钟'
        finish(`${driver.name} · ${frames} 帧 · 提交 ${(frames * 1000 / elapsed).toFixed(1)} Hz · ${clock}\nP50/P95/P99 ${p(0.5)}/${p(0.95)}/${p(0.99)} ms · 慢帧 ${slow} · CPU ${(cpu / frames).toFixed(2)} ms/帧`)
      }
    }
    catch (error) {
      stop()
      fail(error)
    }
  }
  cancel = driver.start(tick)
  return stop
}
