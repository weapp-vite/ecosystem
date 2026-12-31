type Fields = Readonly<Record<string, number>>

/** 单帧 CPU 记录；values 保存回放所需的时间、输入、随机种子或资源用量等数值。 */
export interface RuntimeFrame {
  readonly seq: number
  readonly startMs: number
  readonly cpuMs: number
  readonly phases: Fields
  readonly values: Fields
}

export interface RuntimeProfilerOptions {
  /** 保留最近 1–4096 帧，默认 120。 */
  capacity?: number
  spikeMs?: number
  /** 单调毫秒时钟。默认 Date.now，短阶段可能测得 0。 */
  now?: () => number
}

const empty: Fields = /* @__PURE__ */ Object.freeze(Object.create(null))
const maxFrames = 4096
const maxFields = 32
function checkName(name: string) {
  if (!name.length || name.length > 64) {
    throw new RangeError('Expected a field name of 1–64 characters')
  }
}

function fields(source: Fields, duration: boolean): Fields {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new TypeError('Expected numeric trace fields')
  }
  const names = Object.keys(source)
  if (names.length > maxFields) {
    throw new RangeError('Too many trace fields')
  }
  if (!names.length) {
    return empty
  }
  const copy: Record<string, number> = Object.create(null)
  for (const name of names) {
    checkName(name)
    const value = source[name]
    if (!Number.isFinite(value) || (duration && value < 0)) {
      throw new RangeError('Invalid numeric trace field')
    }
    copy[name] = value
  }
  return Object.freeze(copy)
}

function checkSpike(spikeMs: number) {
  if (!Number.isFinite(spikeMs) || spikeMs <= 0) {
    throw new RangeError('Expected a positive spike threshold')
  }
}

function summarize(frames: readonly RuntimeFrame[], spikeMs: number, phase?: string) {
  const samples: number[] = []
  const spikes: RuntimeFrame[] = []
  let sum = 0
  for (const frame of frames) {
    const ms = phase === undefined ? frame.cpuMs : frame.phases[phase]
    if (ms !== undefined) {
      samples.push(ms)
      sum += ms
      if (ms >= spikeMs) {
        spikes.push(frame)
      }
    }
  }
  samples.sort((a, b) => a - b)
  const count = samples.length
  const rank = (p: number): number | undefined => samples[Math.ceil(count * p) - 1]
  return {
    count,
    mean: count ? sum / count : undefined,
    p50: rank(0.5),
    p95: rank(0.95),
    p99: rank(0.99),
    max: rank(1),
    spikes,
  }
}

/**
 * begin / measure / end 只记录同步 CPU 工作，不把两次回调的等待时间当耗时。
 * 同名阶段累加，嵌套时包含子阶段；每帧最多 32 个阶段及 32 个回放数值。
 * summary 按最近秩取分位数，缺少给定阶段的帧不参与该阶段统计。
 */
export function createRuntimeProfiler(options: RuntimeProfilerOptions = {}) {
  const { capacity = 120, spikeMs = 1000 / 60, now = Date.now } = options
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > maxFrames) {
    throw new RangeError('Invalid trace capacity')
  }
  checkSpike(spikeMs)
  const ring: RuntimeFrame[] = []
  let seq = 0
  let startMs = 0
  let last = 0
  let names = 0
  let depth = 0
  let phases: Record<string, number> | undefined

  function clock() {
    const time = now()
    if (!Number.isFinite(time) || time < 0) {
      throw new RangeError('Invalid profiler clock')
    }
    last = Math.max(last, time)
    return last
  }

  function frames() {
    const result: RuntimeFrame[] = []
    for (let i = seq - ring.length; i < seq; i++) {
      result.push(ring[i % capacity])
    }
    return result
  }

  return {
    begin() {
      if (phases) {
        throw new Error('Frame already started')
      }
      startMs = clock()
      phases = Object.create(null)
      names = 0
    },
    measure<T>(name: string, run: () => T): T {
      if (!phases) {
        throw new Error('No active frame')
      }
      checkName(name)
      if (phases[name] === undefined) {
        if (names === maxFields) {
          throw new RangeError('Too many phases')
        }
        phases[name] = 0
        names++
      }
      const before = clock()
      depth++
      try {
        return run()
      }
      finally {
        depth--
        phases[name] += clock() - before
      }
    },
    /** 放弃渲染失败的当前帧，已提交的历史不受影响。 */
    cancel() {
      if (depth) {
        throw new Error('Phase is still running')
      }
      phases = undefined
    },
    end(values?: Fields): RuntimeFrame {
      if (!phases || depth) {
        throw new Error('Cannot finish frame outside a frame boundary')
      }
      const cpuMs = clock() - startMs
      const payload = values === undefined ? empty : fields(values, false)
      const frame = Object.freeze({ seq: seq + 1, startMs, cpuMs, phases: Object.freeze(phases), values: payload })
      ring[seq++ % capacity] = frame
      phases = undefined
      return frame
    },
    frames,
    /** 场景切换时从下一帧开始重新统计，已导出的记录不受影响。 */
    clear() {
      if (phases) {
        throw new Error('Cannot clear an active frame')
      }
      ring.length = 0
      seq = last = 0
    },
    summary(phase?: string) {
      return summarize(frames(), spikeMs, phase)
    },
    exportTrace() {
      return JSON.stringify({ version: 1, spikeMs, frames: frames() })
    },
  }
}

/**
 * 校验并装入导出的 CPU 记录。playTo 使用相对首个保留帧的毫秒数，按原顺序交付
 * 已到期的帧（含同一毫秒内的多帧），不重复派发；rewind 后可重新驱动应用回放。
 */
export function importRuntimeTrace(json: string) {
  const trace = JSON.parse(json)
  if (trace?.version !== 1 || !Array.isArray(trace.frames) || trace.frames.length > maxFrames) {
    throw new TypeError('Invalid runtime trace')
  }
  const spikeMs: number = trace.spikeMs
  checkSpike(spikeMs)
  const frames: RuntimeFrame[] = []
  for (const entry of trace.frames) {
    const { seq, startMs, cpuMs, phases, values } = entry as RuntimeFrame
    const previous = frames[frames.length - 1]
    if (!Number.isSafeInteger(seq) || seq <= 0 || !Number.isFinite(startMs) || startMs < 0
      || !Number.isFinite(cpuMs) || cpuMs < 0 || (previous && (seq !== previous.seq + 1 || startMs < previous.startMs))) {
      throw new RangeError('Invalid trace sequence or duration')
    }
    frames.push(Object.freeze({ seq, startMs, cpuMs, phases: fields(phases, true), values: fields(values, false) }))
  }
  const origin = frames[0]?.startMs ?? 0
  let cursor = 0
  return {
    frames: Object.freeze(frames),
    get done() { return cursor === frames.length },
    summary(phase?: string) {
      return summarize(frames, spikeMs, phase)
    },
    rewind() {
      cursor = 0
    },
    playTo(elapsedMs: number, visit: (frame: RuntimeFrame) => void) {
      if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
        throw new RangeError('Invalid replay time')
      }
      while (cursor < frames.length && frames[cursor].startMs - origin <= elapsedMs) {
        visit(frames[cursor++])
      }
    },
  }
}
