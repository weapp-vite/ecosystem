import type { SpriteAnimationTicker2D } from './2d/spriteAnimation'
import type { CanvasTarget } from './canvas'
import { createElapsedTimeReader, finiteAnimationTime } from './animationClock'

interface Motion {
  id: number
  readonly advance: (milliseconds: number) => false | void
  readonly zeroFirstFrame: boolean
  readonly local?: boolean
  previous: number | undefined
}

export interface SceneFrameScope extends SpriteAnimationTicker2D {
  setDrawable: (enabled: boolean) => void
  dispose: () => void
}

type FrameClock = Pick<typeof globalThis, 'requestAnimationFrame' | 'cancelAnimationFrame'>

function ignore() {}

/** 页面上的进度动画和逐帧订阅共用一个渲染时钟。 */
export function createTimeline(render: (cycle: number, all: boolean) => void, enterCallback: () => void, exitCallback: () => void) {
  const readNow = createElapsedTimeReader()
  const motions = new Set<Motion>()
  const fallback: FrameClock | undefined = typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function'
    ? { requestAnimationFrame: cb => requestAnimationFrame(cb), cancelAnimationFrame: id => cancelAnimationFrame(id) }
    : undefined
  let clocks: Map<(motion: Motion) => void, FrameClock> | undefined
  let clock: FrameClock | undefined = fallback
  let pending: (() => void) | undefined
  let frameId: number | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  let redrawAll = false
  let nextId = 0
  let visibilityCycle = 0
  let active = false
  let disposed = false
  let frameCycle: number | undefined
  let invalidated = false
  let frameErrors: unknown[] | undefined

  function cancelFrame() {
    if (frameId !== undefined) {
      pending = undefined
      clock!.cancelAnimationFrame(frameId)
      frameId = undefined
    }
    if (timeout !== undefined) {
      pending = undefined
      clearTimeout(timeout)
      timeout = undefined
    }
  }

  function remove(motion: Motion) {
    const removed = motions.delete(motion)
    if (!motions.size && !invalidated) {
      cancelFrame()
    }
    return removed
  }

  function invoke<T>(update: (value: number) => T, value: number, complete?: () => void): T {
    enterCallback()
    try {
      const result = update(value)
      complete?.()
      return result
    }
    finally {
      exitCallback()
    }
  }

  function schedule(started?: number) {
    if (!active || frameCycle !== undefined || frameId !== undefined || timeout !== undefined || (!motions.size && !invalidated)) {
      return
    }
    // 连续帧复用回调；取消后换代，忽略旧宿主迟到的帧。
    pending ??= function frame() {
      if (pending === frame) {
        // eslint-disable-next-line ts/no-use-before-define -- 由宿主在下一帧调用。
        tick()
      }
    }
    if (clock) {
      try {
        frameId = clock.requestAnimationFrame(pending)
      }
      catch (error) {
        if (clock === fallback) {
          throw error
        }
        // 某些宿主会暴露节点接口但拒绝排帧，不让一个坏节点中止整个页面。
        pending = undefined
        clock = fallback
        schedule(started)
      }
    }
    else {
      // 只扣除当前帧的工作时间，不追赶后台或长帧期间错过的帧。
      const elapsed = started === undefined ? 0 : readNow() - started
      const delay = Number.isFinite(elapsed) ? Math.max(1, 16 - Math.max(0, Math.floor(elapsed))) : 16
      timeout = setTimeout(pending, delay)
    }
  }

  function reportSceneError(error: unknown) {
    // 报错处理器可以在 retire 或重绘时抛错，但不应被记作当前动画回调失败。
    if (frameCycle === undefined) {
      throw error
    }
    (frameErrors ??= []).push(error)
  }

  function tick() {
    frameId = undefined
    timeout = undefined
    const cycle = visibilityCycle
    const now = finiteAnimationTime(readNow())
    const lastId = nextId
    frameCycle = cycle
    try {
      for (const motion of motions) {
        // 同步切到后台再回前台时，旧帧不能推进新一轮的动画或继续绘制。
        if (!active || cycle !== visibilityCycle || motion.id > lastId) {
          break
        }
        const delta = now === undefined || motion.previous === undefined ? 0 : Math.max(0, now - motion.previous)
        motion.previous = now
        if (!motion.local) {
          redrawAll = true
        }
        try {
          if (invoke(motion.advance, delta) === false) {
            remove(motion)
          }
        }
        catch (error) {
          remove(motion)
          throw error
        }
      }
      if (active && cycle === visibilityCycle) {
        invalidated = false
        const all = redrawAll
        redrawAll = false
        render(cycle, all)
      }
    }
    catch (error) {
      if (!frameErrors) {
        throw error
      }
      frameErrors.unshift(error)
    }
    finally {
      frameCycle = undefined
      schedule(now)
    }
    if (frameErrors) {
      const errors = frameErrors
      frameErrors = undefined
      throw errors.length === 1 ? errors[0] : new AggregateError(errors, 'Failed to report graphics frame errors')
    }
  }

  function add(advance: Motion['advance'], zeroFirstFrame: boolean) {
    const motion: Motion = {
      id: ++nextId,
      advance,
      zeroFirstFrame,
      previous: zeroFirstFrame ? undefined : finiteAnimationTime(readNow()),
    }
    motions.add(motion)
    return motion
  }

  const onFrame: SpriteAnimationTicker2D['onFrame'] = (update) => {
    if (disposed) {
      return () => {}
    }
    const motion = add(milliseconds => update(milliseconds / 1000), true)
    schedule()
    return () => {
      remove(motion)
    }
  }

  function invalidate() {
    if (!disposed) {
      redrawAll = true
      invalidated = true
      schedule()
    }
  }

  function createFrameScope(isCurrent: () => boolean, onError: (error: unknown) => void, markDirty: () => void, canvas?: CanvasTarget & Partial<FrameClock>): SceneFrameScope {
    let owned: Set<Motion> | undefined
    let drawable = false

    function attach(motion: Motion) {
      // 恢复的订阅从零步进，同时不能进入正在遍历的旧帧。
      motion.previous = undefined
      motion.id = ++nextId
      motions.add(motion)
    }

    return {
      onFrame(update) {
        if (!isCurrent()) {
          return ignore
        }
        const group = owned ??= new Set()
        const motion: Motion = {
          id: 0,
          local: true,
          previous: undefined,
          zeroFirstFrame: true,
          advance(milliseconds) {
            try {
              if (isCurrent()) {
                markDirty()
                if (update(milliseconds / 1000) !== false) {
                  return
                }
              }
            }
            catch (error) {
              if (isCurrent()) {
                onError(error)
              }
            }
            group.delete(motion)
            return false
          },
        }
        group.add(motion)
        if (drawable) {
          attach(motion)
          schedule()
        }
        return () => {
          if (group.delete(motion)) {
            remove(motion)
          }
        }
      },
      invalidate() {
        if (drawable && isCurrent()) {
          markDirty()
          invalidated = true
          schedule()
        }
      },
      setDrawable(enabled) {
        if (drawable === enabled) {
          return
        }
        drawable = enabled
        if (enabled) {
          owned?.forEach(attach)
        }
        else {
          owned?.forEach(remove)
        }
        if (canvas) {
          if (!enabled) {
            clocks?.delete(attach)
          }
          else if (typeof canvas.requestAnimationFrame === 'function' && typeof canvas.cancelAnimationFrame === 'function') {
            (clocks ??= new Map()).set(attach, canvas as FrameClock)
          }
          const next = clocks?.values().next().value ?? fallback
          if (next !== clock) {
            cancelFrame()
            clock = next
          }
        }
        schedule()
      },
      dispose() {
        owned?.forEach(remove)
        owned?.clear()
      },
    }
  }

  function renderNow() {
    // animate/loop 保留同步首绘，但不允许被生命周期废弃的帧绘制。
    if (active && (frameCycle === undefined || frameCycle === visibilityCycle)) {
      render(visibilityCycle, true)
    }
  }

  function start(duration: number, update: (progress: number) => void, complete?: () => void, repeat = false) {
    if (disposed) {
      return () => {}
    }
    if (!Number.isFinite(duration) || duration < 0 || (repeat && duration === 0)) {
      throw new RangeError(repeat
        ? 'Animation period must be a finite positive number'
        : 'Animation duration must be a finite nonnegative number')
    }
    if (duration === 0) {
      invoke(update, 1, complete)
      renderNow()
      return () => {}
    }
    let elapsed = 0
    const motion = add((delta) => {
      elapsed += delta
      if (repeat) {
        elapsed %= duration
      }
      const done = !repeat && elapsed >= duration
      update(done ? 1 : elapsed / duration)
      if (done && remove(motion)) {
        complete?.()
      }
    }, false)
    try {
      invoke(update, 0)
      renderNow()
      schedule()
    }
    catch (error) {
      remove(motion)
      throw error
    }
    return () => {
      remove(motion)
    }
  }

  return {
    get visibilityCycle() { return visibilityCycle },
    renderNow,
    onFrame,
    invalidate,
    createFrameScope,
    reportSceneError,
    animate(duration: number, update: (progress: number) => void, complete?: () => void) {
      return start(duration, update, complete)
    },
    loop(period: number, update: (progress: number) => void) {
      return start(period, update, undefined, true)
    },
    resume() {
      if (!active && !disposed) {
        active = true
        const now = finiteAnimationTime(readNow())
        for (const motion of motions) {
          motion.previous = motion.zeroFirstFrame ? undefined : now
        }
        schedule()
      }
    },
    pause() {
      active = false
      visibilityCycle++
      cancelFrame()
    },
    dispose() {
      disposed = true
      active = false
      invalidated = false
      cancelFrame()
      motions.clear()
      clocks?.clear()
      clock = fallback
    },
  }
}
