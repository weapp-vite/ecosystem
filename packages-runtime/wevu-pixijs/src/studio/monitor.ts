import type { RuntimeQuality, RuntimeQualityOptions } from './runtime'
import { watchCanvasContext } from '../3d/contextRecovery'
import { createLedger } from './monitor/ledger'
import { createRuntimeQuality } from './runtime'

export interface GpuMonitorOptions extends Omit<RuntimeQualityOptions, 'initial'> {
  /** 业务可支配的逻辑存储预算，不是驱动的可用显存。零表示不允许占用。 */
  budgetBytes: number
  /** 可传入预热阶段测得的单帧耗时，用它限制能力探测得出的初始档位。 */
  initialFrameMs?: number
}

export interface GpuCapabilities {
  maxTextureSize: number
  maxTextureUnits: number
}

function checkBudget(bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes < 0) {
    throw new RangeError('Expected a non-negative GPU byte budget')
  }
}

function initialQuality(caps: GpuCapabilities | undefined, frameMs: number | undefined, budgetMs = 1000 / 60): RuntimeQuality {
  if (frameMs !== undefined && (!Number.isFinite(frameMs) || frameMs < 0)) {
    throw new RangeError('Invalid initial frame time')
  }
  if ((caps && (caps.maxTextureSize < 4096 || caps.maxTextureUnits < 8)) || (frameMs !== undefined && frameMs > budgetMs * 1.1)) {
    return 'low'
  }
  if (caps && caps.maxTextureSize >= 8192 && caps.maxTextureUnits >= 16 && (frameMs === undefined || frameMs < budgetMs * 0.85)) {
    return 'high'
  }
  return 'medium'
}

function capabilities(gl: WebGLRenderingContext) {
  return {
    maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)),
    maxTextureUnits: Number(gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)),
  }
}

const scales = { high: 1, medium: 0.5, low: 0.25 } as const

function track(options: GpuMonitorOptions, caps?: GpuCapabilities) {
  let { budgetBytes } = options
  const { initialFrameMs, budgetMs, upFrames, downFrames } = options
  checkBudget(budgetBytes)
  let ledger = createLedger()
  function createQuality(device?: GpuCapabilities) {
    const initial = initialQuality(device, initialFrameMs, budgetMs)
    return createRuntimeQuality({ initial, budgetMs, upFrames, downFrames })
  }
  let quality = createQuality(caps)
  let lost = false
  let closed = false
  let generation = 0
  function pressure() {
    return ledger.bytes() / Math.max(1, budgetBytes)
  }
  function tracks(method: PropertyKey): method is keyof typeof ledger.calls {
    return Object.prototype.hasOwnProperty.call(ledger.calls, method)
  }
  const observer = {
    get lost() { return lost },
    get level() { return quality.level },
    get scale() { return scales[quality.level] },
    record(method: string, args: readonly unknown[]) {
      if (!closed && !lost && tracks(method)) {
        Reflect.apply(ledger.calls[method], undefined, args)
      }
    },
    setBudget(bytes: number) {
      checkBudget(bytes)
      budgetBytes = bytes
    },
    /** 帧尾采样返回建议的离屏宽高比例。省略帧耗时则只用存储压力调档。 */
    sample(frameMs = 0) {
      if (!lost && !closed) {
        quality.sample(frameMs, pressure())
      }
      return scales[quality.level]
    },
    stats() {
      const stats = ledger.stats()
      return {
        ...stats,
        budgetBytes,
        overBudgetBytes: Math.max(0, stats.bytes - budgetBytes),
        pressure: pressure(),
        level: quality.level,
        scale: scales[quality.level],
        generation,
        lost,
      }
    },
    contextLost() {
      if (!lost && !closed) {
        ledger = createLedger()
        generation++
        lost = true
      }
    },
    contextRestored(next = caps) {
      if (lost && !closed) {
        caps = next
        quality = createQuality(next)
        lost = false
      }
    },
    dispose() {
      if (!closed) {
        closed = true
        ledger = createLedger()
      }
    },
  }
  return { observer, tracks }
}

/**
 * 给已有 WebGL 指令分发器使用：每条成功调用后传入 record(方法名, 原始参数)。
 * 从默认绑定状态开始，每个上下文独享一个观察器；对象须显式 delete。仅计逻辑存储，
 * 不含默认帧缓冲、着色器、驱动填充及延迟回收；未知内部格式计零。
 */
export function createGpuObserver(options: GpuMonitorOptions, caps?: GpuCapabilities) {
  return track(options, caps).observer
}

/**
 * 在首次绑定前接入；后续统一使用返回值的 gl，原上下文和全局 API 不会被改写。
 * 原生函数始终以原上下文为接收者。仅统计未抛异常的请求，不消费应用的 getError()；
 * 仅以错误码报告的失败无法识别。无上下文事件的宿主可显式通知丢失和恢复。
 * dispose 只停止观察，资源仍由创建方负责销毁。
 */
export function createGpuMonitor<T extends WebGLRenderingContext>(context: T, options: GpuMonitorOptions) {
  const { observer, tracks } = track(options, capabilities(context))
  const restore = () => observer.contextRestored(capabilities(context))
  const methods = new Map<PropertyKey, unknown>()
  let disposed = false
  let detach: (() => void) | undefined
  function poll() {
    if (!disposed && !detach && context.isContextLost) {
      if (context.isContextLost()) {
        observer.contextLost()
      }
      else if (observer.lost) {
        restore()
      }
    }
  }
  const gl = new Proxy(Object.create(context) as T, {
    get(_, key) {
      const cached = methods.get(key)
      if (cached) {
        return cached
      }
      const member = Reflect.get(context, key, context)
      if (typeof member !== 'function' || key === 'constructor') {
        return member
      }
      const method = tracks(key)
        ? (...args: unknown[]) => {
            const result = Reflect.apply(member, context, args)
            if (observer.lost) {
              poll()
            }
            observer.record(key, args)
            return result
          }
        : member.bind(context)
      methods.set(key, method)
      return method
    },
  })
  const { dispose, sample, stats } = observer
  if (context.isContextLost?.()) {
    observer.contextLost()
  }
  if (context.canvas) {
    detach = watchCanvasContext(context.canvas, observer.contextLost, restore)
  }
  return Object.assign(observer, {
    gl,
    sample(frameMs?: number) {
      poll()
      return sample(frameMs)
    },
    stats() {
      poll()
      return stats()
    },
    dispose() {
      if (!disposed) {
        disposed = true
        dispose()
        detach?.()
      }
    },
  })
}
