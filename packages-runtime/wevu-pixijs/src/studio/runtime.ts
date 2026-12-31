export * from './runtime/cache'
export * from './runtime/profile'
export * from './runtime/snapshot'

/** 从省电到高画质；应用可据此调整粒子上限、离屏分辨率或材质。 */
export type RuntimeQuality = 'low' | 'medium' | 'high'

export interface RuntimeQualityOptions {
  /** 可按设备能力选择初始档，之后只看实测数据。 */
  initial?: RuntimeQuality
  budgetMs?: number
  /** 连续过载、连续富余的帧数。 */
  downFrames?: number
  upFrames?: number
}

/**
 * 按实测帧耗时和资源占用率逐档调节。手动档不随帧耗时改变；收到系统内存告警时
 * 立即切到低档并恢复自动调节，重新积累完整的稳定窗口后才允许回升。
 */
export function createRuntimeQuality(options: RuntimeQualityOptions = {}) {
  const { initial = 'medium', budgetMs = 1000 / 60, downFrames = 4, upFrames = 60 } = options
  if (!Number.isFinite(budgetMs) || budgetMs <= 0 || !Number.isSafeInteger(downFrames) || downFrames <= 0
    || !Number.isSafeInteger(upFrames) || upFrames <= 0) {
    throw new RangeError('Invalid quality budget or sample window')
  }
  let level = initial
  let mode: RuntimeQuality | 'auto' = 'auto'
  let slow = 0
  let stable = 0
  function change(next: RuntimeQuality, control: RuntimeQuality | 'auto') {
    mode = control
    slow = stable = 0
    level = next
    return level
  }
  return {
    get level() { return level },
    get mode() { return mode },
    setMode(next: RuntimeQuality | 'auto') {
      return change(next === 'auto' ? level : next, next)
    },
    memoryWarning() {
      return change('low', 'auto')
    },
    /** pressure 为占用量 / 预算，可大于 1；无效采样不参与统计。 */
    sample(frameMs: number, pressure = 0): RuntimeQuality {
      if (mode !== 'auto' || !Number.isFinite(frameMs) || frameMs < 0 || !Number.isFinite(pressure) || pressure < 0) {
        return level
      }
      slow = frameMs > budgetMs * 1.1 || pressure >= 0.95 ? slow + 1 : 0
      stable = frameMs < budgetMs * 0.85 && pressure <= 0.7 ? stable + 1 : 0
      if (slow >= downFrames) {
        return change(level === 'high' ? 'medium' : 'low', 'auto')
      }
      if (stable >= upFrames) {
        return change(level === 'low' ? 'medium' : 'high', 'auto')
      }
      return level
    },
  }
}
