import type { MiniGameAudioInterruptionHost } from '../gameAudio'
import { watchInterruption } from '../gameAudio'

/** 分声道 PCM，声道长度相同，样本范围 -1 到 1。播放期间借用数组，不复制或改写。 */
export interface AudioClip {
  readonly sampleRate: number
  readonly channels: readonly [Float32Array] | readonly [Float32Array, Float32Array]
}

export interface AudioPoint {
  x: number
  y: number
  z?: number
}

export interface AudioGain {
  readonly volume: number
  /** 立即设置 0–1 的增益并取消当前渐变。 */
  setVolume: (value: number) => void
  /** 按采样时钟从当前值线性过渡，时长单位为秒。 */
  fadeTo: (value: number, seconds: number) => void
}

export interface AudioBus extends AudioGain {
  readonly name: string
  readonly parent?: AudioBus
  readonly muted: boolean
  setMuted: (muted: boolean) => void
  /** 包括子总线中的声部，不释放可复用槽位。 */
  stopAll: (seconds?: number) => void
}

export interface AudioPlayOptions {
  bus?: AudioBus
  volume?: number
  fadeIn?: number
  loop?: boolean
  /** 越大越重要。抢占同优先级中最早的声部。 */
  priority?: number
  /** 播放速率，0.125–8，连同音高一起改变。 */
  rate?: number
  /** 无空间定位时的左右偏移，-1 为最左，1 为最右。 */
  pan?: number
  position?: AudioPoint
  /** 内圈不衰减，外圈以外静音，默认 1 和 10。 */
  near?: number
  far?: number
}

export type AudioVoiceState = 'playing' | 'paused' | 'releasing' | 'ended' | 'stopped' | 'stolen'

export interface AudioVoice extends AudioGain {
  readonly state: AudioVoiceState
  readonly bus: AudioBus
  /** 已播放至源音频中的秒数，循环时回绕。 */
  readonly time: number
  setPan: (value: number) => void
  /** 清除位置后使用非空间声像。 */
  setPosition: (position?: AudioPoint) => void
  pause: () => void
  resume: () => void
  stop: (seconds?: number) => void
}

interface Ramp {
  value: number
  target: number
  step: number
  remaining: number
}

interface BusState {
  owner: AudioBus
  parent?: BusState
  gain: Ramp
  muted: boolean
  level: number
}

interface Slot {
  clip?: AudioClip
  handle?: AudioVoice
  retire?: (reason: AudioVoiceState) => void
  bus: BusState
  state: AudioVoiceState
  serial: number
  index: number
  // 相位单位是 1 / 输出采样率 个源帧，常速重采样整数累加，不在边界多播一帧。
  phase: number
  period: number
  advance: number
  loop: boolean
  priority: number
  gain: Ramp
  pan: number
  position?: AudioPoint
  near: number
  far: number
  left: number
  right: number
}

function checkVolume(value: number) {
  if (!(value >= 0 && value <= 1 && Number.isFinite(value))) {
    throw new RangeError('Audio gain must be between 0 and 1')
  }
}

function checkPoint(point: AudioPoint) {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || (point.z !== undefined && !Number.isFinite(point.z))) {
    throw new RangeError('Invalid audio position')
  }
}

function checkPan(pan: number) {
  if (!Number.isFinite(pan) || Math.abs(pan) > 1) {
    throw new RangeError('Audio pan must be between -1 and 1')
  }
}

function ramp(value: number): Ramp {
  return { value, target: value, remaining: 0, step: 0 }
}

function schedule(gain: Ramp, target: number, frames: number) {
  gain.target = target
  gain.remaining = frames
  if (frames === 0) {
    gain.value = target
    gain.step = 0
  }
  else {
    gain.step = (target - gain.value) / frames
  }
}

function advance(gain: Ramp) {
  if (gain.remaining > 0) {
    gain.value = --gain.remaining ? gain.value + gain.step : gain.target
  }
}

function overlaps(a: Float32Array, b: Float32Array) {
  return a.buffer === b.buffer && a.byteOffset < b.byteOffset + b.byteLength && b.byteOffset < a.byteOffset + a.byteLength
}

/**
 * 确定性双声道混音器。render 每次覆写一块左右缓冲，不调用宿主、不读取墙钟。
 * 主总线和子总线的增益逐级相乘，静音不冻结进度，暂停冻结时间。仅最终输出做硬限幅。
 */
export function createAudioMixer(options: {
  sampleRate?: number
  maxVoices?: number
  interruptionHost?: MiniGameAudioInterruptionHost
} = {}) {
  const { sampleRate = 44100, maxVoices = 16 } = options
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000
    || !Number.isInteger(maxVoices) || maxVoices < 1 || maxVoices > 256) {
    throw new RangeError('Invalid mixer sample rate or voice limit')
  }
  const buses = new Map<string, BusState>()
  const routing: BusState[] = []
  const active: Slot[] = []
  const idle: Slot[] = []
  const owned = new WeakMap<AudioVoice, Slot>()
  const listener = { x: 0, y: 0, z: 0, rightX: 1, rightY: 0 }
  let paused = false
  let interrupted = false
  let disposed = false
  let serial = 0
  let stolen = 0
  let reused = 0
  let rejected = 0
  let time = 0
  let clipCount = 0
  let peakLeft = 0
  let peakRight = 0

  function live() {
    if (disposed) {
      throw new Error('Audio mixer is disposed')
    }
  }
  function duration(seconds: number) {
    const frames = Math.round(seconds * sampleRate)
    if (seconds < 0 || !Number.isFinite(seconds) || !Number.isSafeInteger(frames)) {
      throw new RangeError('Invalid audio fade duration')
    }
    return frames
  }
  function busState(bus: AudioBus) {
    const state = buses.get(bus.name)
    if (!state || state.owner !== bus) {
      throw new Error('Unknown audio bus')
    }
    return state
  }
  function release(slot: Slot, reason: 'stopped' | 'ended' | 'stolen') {
    const last = active.pop()!
    if (last !== slot) {
      active[slot.index] = last
      last.index = slot.index
    }
    slot.state = reason
    slot.retire!(reason)
    slot.retire = undefined
    slot.clip = undefined
    owned.delete(slot.handle!)
    slot.handle = undefined
    idle.push(slot)
  }
  function stop(slot: Slot, frames: number) {
    if (!frames || slot.state === 'paused' || slot.gain.value === 0) {
      release(slot, 'stopped')
    }
    else {
      slot.state = 'releasing'
      schedule(slot.gain, 0, frames)
    }
  }
  function createBus(name: string, parent?: AudioBus): AudioBus {
    live()
    if (!name.trim() || buses.has(name)) {
      throw new Error('Empty or duplicate audio bus name')
    }
    const ancestor = parent ? busState(parent) : buses.get('master')
    const gain = ramp(1)
    let state: BusState
    const bus: AudioBus = {
      name,
      parent: ancestor?.owner,
      get volume() { return gain.value },
      get muted() { return state.muted },
      setVolume(value) {
        live()
        checkVolume(value)
        schedule(gain, value, 0)
      },
      fadeTo(value, seconds) {
        live()
        checkVolume(value)
        schedule(gain, value, duration(seconds))
      },
      setMuted(value) {
        live()
        state.muted = value
      },
      stopAll(seconds = 0) {
        live()
        const frames = duration(seconds)
        for (let i = active.length - 1; i >= 0; i--) {
          const slot = active[i]!
          for (let ancestor: BusState | undefined = slot.bus; ancestor; ancestor = ancestor.parent) {
            if (ancestor === state) {
              stop(slot, frames)
              break
            }
          }
        }
      },
    }
    state = { owner: bus, parent: ancestor, gain, muted: false, level: 1 }
    routing.push(state)
    buses.set(name, state)
    return bus
  }
  const master = createBus('master')
  function acquire(priority: number, protect?: Slot): Slot | undefined {
    if (active.length >= maxVoices) {
      let victim: Slot | undefined
      for (const candidate of active) {
        if (candidate === protect || candidate.priority > priority) {
          continue
        }
        if (!victim || candidate.priority < victim.priority || (candidate.priority === victim.priority && candidate.serial < victim.serial)) {
          victim = candidate
        }
      }
      if (!victim) {
        rejected++
        return undefined
      }
      release(victim, 'stolen')
      stolen++
    }
    if (idle.length) {
      reused++
      return idle.pop()!
    }
    return {
      bus: busState(master),
      state: 'stopped',
      serial: 0,
      index: -1,
      phase: 0,
      period: 0,
      advance: 1,
      loop: false,
      priority: 0,
      gain: ramp(1),
      pan: 0,
      near: 1,
      far: 10,
      left: 1,
      right: 1,
    }
  }
  function handle(slot: Slot, rate: number): AudioVoice {
    const bus = slot.bus.owner
    const id = slot.serial
    let retired: AudioVoiceState = 'ended'
    let finalTime = 0
    slot.retire = (reason) => {
      retired = reason
      finalTime = slot.phase / (sampleRate * rate)
    }
    const current = () => slot.serial === id && slot.clip !== undefined
    function fadeTo(value: number, seconds: number) {
      if (current() && slot.state !== 'releasing') {
        checkVolume(value)
        schedule(slot.gain, value, duration(seconds))
      }
    }
    const voice: AudioVoice = {
      bus,
      get state() { return current() ? slot.state : retired },
      get volume() { return current() ? slot.gain.value : 0 },
      get time() { return current() ? slot.phase / (sampleRate * rate) : finalTime },
      fadeTo,
      setVolume: value => fadeTo(value, 0),
      setPan(value) {
        if (current()) {
          checkPan(value)
          slot.pan = value
        }
      },
      setPosition(value) {
        if (current()) {
          if (value) {
            checkPoint(value)
          }
          slot.position = value && { ...value }
        }
      },
      pause() {
        if (current() && slot.state === 'playing') {
          slot.state = 'paused'
        }
      },
      resume() {
        if (current() && slot.state === 'paused') {
          slot.state = 'playing'
        }
      },
      stop(seconds = 0) {
        if (current()) {
          stop(slot, duration(seconds))
        }
      },
    }
    return voice
  }
  function play(clip: AudioClip, opts: AudioPlayOptions = {}, protect?: Slot) {
    live()
    const { volume = 1, priority = 0, rate = 1, pan = 0, position, near = 1, far = 10, fadeIn = 0 } = opts
    const frames = duration(fadeIn)
    const bus = busState(opts.bus ?? master)
    checkVolume(volume)
    checkPan(pan)
    if (position) {
      checkPoint(position)
    }
    if (!Number.isInteger(clip.sampleRate) || clip.sampleRate < 8000 || clip.sampleRate > 192000
      || !(clip.channels.length === 1 || clip.channels.length === 2) || !clip.channels[0].length
      || clip.channels.some(data => !(data instanceof Float32Array) || data.length !== clip.channels[0].length)) {
      throw new RangeError('Invalid PCM clip')
    }
    if (!Number.isFinite(priority) || !Number.isFinite(rate) || rate < 0.125 || rate > 8
      || !(Number.isFinite(near) && Number.isFinite(far) && near >= 0 && far > near)) {
      throw new RangeError('Invalid audio playback options')
    }
    if (protect && !frames) {
      release(protect, 'stopped')
    }
    const slot = acquire(priority, frames ? protect : undefined)
    if (!slot) {
      return undefined
    }
    slot.clip = clip
    slot.state = 'playing'
    slot.serial = ++serial
    slot.index = active.length
    slot.bus = bus
    slot.priority = priority
    slot.phase = 0
    slot.period = clip.channels[0].length * sampleRate
    slot.advance = clip.sampleRate * rate
    slot.loop = opts.loop ?? false
    slot.pan = pan
    slot.position = position && { ...position }
    slot.near = near
    slot.far = far
    slot.gain.value = 0
    schedule(slot.gain, volume, frames)
    slot.handle = handle(slot, clip.sampleRate)
    active.push(slot)
    owned.set(slot.handle, slot)
    return slot.handle
  }
  function spatial(slot: Slot) {
    let pan = slot.pan
    let level = 1
    const point = slot.position
    if (point) {
      const dx = point.x - listener.x
      const dy = point.y - listener.y
      const distance = Math.hypot(dx, dy, (point.z ?? 0) - listener.z)
      if (distance >= slot.far) {
        slot.left = slot.right = 0
        return
      }
      pan = distance === 0 ? 0 : (dx * listener.rightX + dy * listener.rightY) / Math.max(distance, slot.near)
      level = Math.min(1, (slot.far - distance) / (slot.far - slot.near))
    }
    const mono = slot.clip!.channels.length === 1
    const angle = (pan + 1) * Math.PI / 4
    slot.left = level * (mono ? Math.cos(angle) : Math.cos(Math.max(0, pan) * Math.PI / 2))
    slot.right = level * (mono ? Math.sin(angle) : Math.cos(Math.min(0, pan) * Math.PI / 2))
  }
  function render(left: Float32Array, right: Float32Array) {
    live()
    if (!(left instanceof Float32Array && right instanceof Float32Array) || left.length !== right.length || overlaps(left, right)) {
      throw new RangeError('Expected two non-overlapping Float32Array channels')
    }
    for (const slot of active) {
      for (const source of slot.clip!.channels) {
        if (overlaps(left, source) || overlaps(right, source)) {
          throw new Error('Mixer output overlaps its source')
        }
      }
      spatial(slot)
    }
    peakLeft = peakRight = 0
    if (paused || interrupted) {
      left.fill(0)
      right.fill(0)
      return
    }
    for (let frame = 0; frame < left.length; frame++) {
      for (let i = 0; i < routing.length; i++) {
        const bus = routing[i]!
        bus.level = bus.muted ? 0 : bus.gain.value * (bus.parent?.level ?? 1)
        advance(bus.gain)
      }
      let l = 0
      let r = 0
      for (let i = active.length - 1; i >= 0; i--) {
        const slot = active[i]!
        if (slot.state === 'paused') {
          continue
        }
        const channels = slot.clip!.channels
        const a = channels[0]
        const b = channels[1] ?? a
        const gain = slot.bus.level * slot.gain.value
        if (gain && (slot.left || slot.right)) {
          const cursor = slot.phase / sampleRate
          const at = Math.floor(cursor)
          const next = at + 1 < a.length ? at + 1 : slot.loop ? 0 : at
          const t = cursor - at
          l += gain * slot.left * (a[at]! + (a[next]! - a[at]!) * t)
          r += gain * slot.right * (b[at]! + (b[next]! - b[at]!) * t)
        }
        advance(slot.gain)
        slot.phase += slot.advance
        if (slot.state === 'releasing' && !slot.gain.remaining) {
          release(slot, 'stopped')
        }
        else if (slot.phase >= slot.period) {
          if (slot.loop) {
            slot.phase %= slot.period
          }
          else {
            slot.phase = slot.period
            release(slot, 'ended')
          }
        }
      }
      if (Math.abs(l) > 1 || Math.abs(r) > 1) {
        clipCount++
      }
      left[frame] = Number.isFinite(l) ? Math.max(-1, Math.min(l, 1)) : 0
      right[frame] = Number.isFinite(r) ? Math.max(-1, Math.min(r, 1)) : 0
      peakLeft = Math.max(peakLeft, Math.abs(left[frame]!))
      peakRight = Math.max(peakRight, Math.abs(right[frame]!))
    }
    time += left.length
  }
  const detach = options.interruptionHost && watchInterruption(options.interruptionHost, (ongoing) => {
    interrupted = ongoing
  }, () => {
    interrupted = false
  })
  return {
    sampleRate,
    maxVoices,
    master,
    createBus,
    get activeVoices() { return active.length },
    get poolSize() { return active.length + idle.length },
    get steals() { return stolen },
    get reuses() { return reused },
    get rejections() { return rejected },
    get renderedFrames() { return time },
    get clippedFrames() { return clipCount },
    get peakLeft() { return peakLeft },
    get peakRight() { return peakRight },
    get paused() { return paused || interrupted },
    /** yaw 为绕 Z 轴的弧度，0 时世界 +X 在右侧。 */
    setListener(point: AudioPoint, yaw = 0) {
      live()
      checkPoint(point)
      if (!Number.isFinite(yaw)) {
        throw new RangeError('Invalid listener rotation')
      }
      listener.x = point.x
      listener.y = point.y
      listener.z = point.z ?? 0
      listener.rightX = Math.cos(yaw)
      listener.rightY = Math.sin(yaw)
    },
    play: (clip: AudioClip, settings?: AudioPlayOptions) => play(clip, settings),
    /** 无可抢占声部时返回 undefined，旧声音保持原样。 */
    crossfade(from: AudioVoice, clip: AudioClip, seconds: number, settings: Omit<AudioPlayOptions, 'fadeIn'> = {}) {
      live()
      const previous = owned.get(from)
      if (!previous || previous.state !== 'playing') {
        throw new Error('Expected a playing voice owned by this mixer')
      }
      const frames = duration(seconds)
      const next = play(clip, { bus: from.bus, loop: previous.loop, priority: previous.priority, ...settings, fadeIn: seconds }, previous)
      if (next && frames) {
        stop(previous, frames)
      }
      return next
    },
    render,
    pause() {
      live()
      paused = true
    },
    resume() {
      live()
      paused = false
    },
    dispose() {
      if (disposed) {
        return
      }
      master.stopAll()
      idle.length = 0
      routing.length = 0
      buses.clear()
      disposed = true
      detach?.()
    },
  }
}

export type AudioMixer = ReturnType<typeof createAudioMixer>
