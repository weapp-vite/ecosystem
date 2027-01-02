import type { RuntimeFrame } from '../studio/runtime/profile'
import { createFixedStep } from '../gameFixedStep'
import { createRuntimeProfiler } from '../studio/runtime/profile'

/** 宿主提供同步更新、绘制和可选的单调毫秒时钟。 */
export interface DebugClockOptions {
  update: (seconds: number) => void
  draw: () => void
  now?: () => number
  /** 保留最近的运行帧数，默认 120。 */
  capacity?: number
  /** 固定更新步长（秒），默认 1 / 60。 */
  step?: number
  /** 慢帧间隔下限（毫秒），默认 33.3。 */
  spikeMs?: number
  maxSteps?: number
}

function describeFrame({ seq, values, phases, cpuMs }: RuntimeFrame) {
  return { seq, tick: values.tick, intervalMs: values.intervalMs, updateMs: phases.update, drawMs: phases.draw, cpuMs }
}

/** 初始暂停，不注册定时器。宿主只传入运行期间的帧间隔，恢复时可从 0 开始。 */
export function createDebugClock(options: DebugClockOptions) {
  const { update, draw, step = 1 / 60, spikeMs = 33.3 } = options
  const profile = createRuntimeProfiler({ now: options.now, capacity: options.capacity, spikeMs })
  let tick = 0
  let running = false
  let disposed = false
  const fixed = createFixedStep((seconds) => {
    update(seconds)
    tick++
  }, options)

  function pause() {
    running = false
    fixed.reset()
  }

  /** 帧间隔决定帧率、分位数和最慢帧；CPU 耗时只统计同步工作。 */
  function stats() {
    const frames = profile.frames()
    const count = frames.length
    const intervals: number[] = []
    let worst: RuntimeFrame | undefined
    let elapsed = 0
    let slow = 0
    let updateMs = 0
    let drawMs = 0
    let cpuMs = 0
    for (const frame of frames) {
      const ms = frame.values.intervalMs
      intervals.push(ms)
      elapsed += ms
      if (ms >= spikeMs) {
        slow++
      }
      if (!worst || ms > worst.values.intervalMs) {
        worst = frame
      }
      updateMs += frame.phases.update
      drawMs += frame.phases.draw
      cpuMs += frame.cpuMs
    }
    const sorted = intervals.slice().sort((a, b) => a - b)
    return {
      count,
      fps: elapsed ? count * 1000 / elapsed : 0,
      p95: sorted[Math.ceil(count * 0.95) - 1] ?? 0,
      p99: sorted[Math.ceil(count * 0.99) - 1] ?? 0,
      max: worst?.values.intervalMs ?? 0,
      slow,
      updateMs: count ? updateMs / count : 0,
      drawMs: count ? drawMs / count : 0,
      cpuMs: count ? cpuMs / count : 0,
      worst: worst && describeFrame(worst),
      intervals,
    }
  }

  return {
    get running() { return running },
    get tick() { return tick },
    play() {
      running = !disposed
    },
    pause,
    frame(elapsedMs: number) {
      if (!running) {
        return
      }
      if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
        throw new RangeError('Expected a finite non-negative frame interval')
      }
      profile.begin()
      try {
        profile.measure('update', () => fixed.advance(elapsedMs / 1000))
        if (disposed) {
          profile.cancel()
          return
        }
        profile.measure('draw', draw)
        profile.end({ tick, intervalMs: elapsedMs })
      }
      catch (error) {
        profile.cancel()
        pause()
        throw error
      }
    },
    /** 单步不占用运行帧窗口，也不保留暂停前的余量。 */
    step() {
      if (!disposed) {
        pause()
        fixed.advance(step)
        if (!disposed) {
          draw()
        }
      }
    },
    stats,
    clear: profile.clear,
    exportTrace: profile.exportTrace,
    dispose() {
      disposed = true
      pause()
    },
  }
}
