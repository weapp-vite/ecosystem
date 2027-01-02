import type { Driver } from '../scheduling'
import { createInterpolatedRigidBatch3D } from '@wevu/pixijs/physics'
import { denseEndurance } from '../denseEndurance'
import { runDenseWorker } from '../denseWorker'
import { frameDrivers, realtimeFrames } from '../scheduling'
import { daylight, optics } from './lighting'
import { graphicsSample, SamplingClockError, textureCycle } from './trialStats'
import { typecase } from './typecase'

export type RunMode = 'full' | 'short' | 'graphics'
export const stages = ['万体持续施力', '图集与纹理回收', '级联与点光阴影', '反射、遮蔽与体积光']

interface Observer {
  progress: (stage: number, seconds: number, partial?: string) => void
  record: (stage: number, summary: string, detail: string) => void
  finish: (result: string) => void
  fail: (error: unknown) => void
}

function checkContext(gl: WebGLRenderingContext) {
  if (gl.isContextLost?.() || gl.getError() !== gl.NO_ERROR) {
    throw new Error('WebGL 上下文丢失或提交异常')
  }
}

function graphicsStage(canvas: WechatMiniprogram.Canvas, index: number, short: boolean, duration: number) {
  canvas.width = 384
  canvas.height = 288
  const gl = canvas.getContext('webgl') as unknown as WebGLRenderingContext
  checkContext(gl)
  if (index === 1) {
    const cache = typecase.create(canvas)
    const cycles = short ? 1 : 2
    const cycle = textureCycle(cycles)
    let mode = -1
    const span = duration / (3 * cycles)
    return {
      draw(elapsed: number) {
        const slot = Math.floor(Math.min(elapsed, span * cycles * 3 - 1) / span) % 3
        if (slot !== mode && slot === 1) {
          const before = cache.stats.textureBytes
          cache.pick()
          cycle.pressure(before, cache.stats.textureBytes)
        }
        mode = slot
        cache.draw(elapsed / 1000, slot === 1 ? 2 : 1)
        const s = cache.stats
        cycle.observe(slot, s.filterScale, s.textureBytes, s.maxTextureBytes)
      },
      close() {
        const evictions = cache.atlas.evictions
        cache.dispose()
        checkContext(gl)
        return cycle.finish(cache.stats.textureBytes, evictions)
      },
      dispose: cache.dispose,
    }
  }
  const shadows = index === 2
  const scene = (shadows ? daylight : optics).create(canvas)
  return {
    draw(elapsed: number) {
      scene.draw(elapsed / 1000, shadows ? 3 : 4)
    },
    close() {
      scene.dispose()
      checkContext(gl)
      return shadows ? '3 级平行光 + 点光 6 面 · 每面 256 px' : 'SSR 32 步 + SSAO 14 样本 + 体积光 12 步'
    },
    dispose: scene.dispose,
  }
}

/** 按阶段独占同一画布。先终止 Worker 和渲染器，再进入下一阶段，不并行污染样本。 */
export function runTrial(canvas: WechatMiniprogram.Canvas, mode: RunMode, observer: Observer) {
  const short = mode === 'short'
  const warm = short ? 250 : 1000
  const duration = short ? 1800 : 12000
  let active = true
  let cancel: (() => void) | undefined
  let dispose: (() => void) | undefined
  let next: ReturnType<typeof setTimeout> | undefined
  let watchdog: ReturnType<typeof setInterval> | undefined
  let passed = true
  let failures = 0
  let stage = mode === 'graphics' ? 1 : 0
  function release() {
    if (next !== undefined) {
      clearTimeout(next)
      next = undefined
    }
    if (watchdog !== undefined) {
      clearInterval(watchdog)
      watchdog = undefined
    }
    cancel?.()
    cancel = undefined
    const close = dispose
    dispose = undefined
    close?.()
  }
  function stop() {
    active = false
    release()
  }
  function fail(error: unknown) {
    if (active) {
      stop()
      observer.fail(error)
    }
  }
  function physics(advance: () => void) {
    canvas.width = 480
    canvas.height = 480
    const renderer = createInterpolatedRigidBatch3D(canvas, 10000)
    dispose = renderer.dispose
    renderer.resize(480, 480)
    const trial = denseEndurance(short, (seconds, report) => observer.progress(0, seconds, report), 'steady')
    cancel = runDenseWorker(renderer, { position: [135, 60, 85], target: [5, 5, 50] }, realtimeFrames(Date.now), (report) => {
      const stats = trial.summary!
      passed = short || stats.passed === true
      observer.record(0, `${stats.hz.toFixed(2)} Hz · P99 最差 ${stats.worstP99} ms`, report)
      advance()
    }, fail, false, { trial })
  }
  function graphics(driver: Driver, advance: () => void, reject: (error: unknown) => void) {
    const index = stage
    const sample = graphicsSample(warm, duration)
    const setup = Date.now()
    const scene = graphicsStage(canvas, stage, short, duration)
    const created = Date.now() - setup
    dispose = scene.dispose
    let last = Date.now()
    let shown = -1
    watchdog = setInterval(() => {
      if (Date.now() - last > 15000) {
        fail('超过 15 秒没有画面')
      }
    }, 5000)
    cancel = driver.start(() => {
      if (!active || index !== stage) {
        return
      }
      try {
        const now = Date.now()
        const elapsed = sample.elapsed(now)
        scene.draw(elapsed)
        last = Date.now()
        const result = sample.submitFrame(now, last)
        if (result) {
          dispose = undefined
          const detail = scene.close()
          passed &&= result.realtime
          observer.record(stage, `${result.hz.toFixed(1)} 次/秒`, `${driver.name} · 建场 ${created} ms · ${detail}\n${result.text}`)
          advance()
        }
        else if (elapsed >= shown) {
          shown = elapsed + 1000
          observer.progress(stage, Math.floor(elapsed / 1000))
        }
      }
      catch (error) {
        reject(error)
      }
    })
  }
  function start() {
    if (!active) {
      return
    }
    const index = stage
    function advance(failure?: { error: unknown }) {
      if (!active || stage !== index) {
        return
      }
      try {
        release()
        if (failure) {
          checkContext(canvas.getContext('webgl') as unknown as WebGLRenderingContext)
        }
      }
      catch (reason) {
        fail(`${failure ? `${String(failure.error)}；` : ''}清理或上下文检查失败：${String(reason)}`)
        return
      }
      if (failure) {
        failures++
        observer.record(index, '失败', String(failure.error))
      }
      if (++stage === stages.length) {
        active = false
        if (failures) {
          observer.finish(`已结束 · ${failures} 项失败 · 样本不完整`)
          return
        }
        observer.finish(short ? '短测完成 · 非耐久结果' : `${mode === 'graphics' ? '图形专项' : '联合压测'} · ${passed ? '提交节拍达标' : '未达实时节拍'}`)
      }
      else {
        next = setTimeout(start, 0)
      }
    }
    function reject(error: unknown) {
      // Worker、共享上下文和看门狗故障中断整轮；局部渲染故障允许下一项独立采样。
      if (index === 0 || error instanceof SamplingClockError) {
        fail(error)
      }
      else {
        advance({ error })
      }
    }
    observer.progress(stage, 0)
    try {
      if (stage === 0) {
        physics(advance)
      }
      else {
        graphics(frameDrivers(canvas, Date.now)[0]!, advance, reject)
      }
    }
    catch (error) {
      reject(error)
    }
  }
  next = setTimeout(start, 0)
  return stop
}
