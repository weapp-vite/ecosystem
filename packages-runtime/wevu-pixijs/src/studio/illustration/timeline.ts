import type { Json } from './json'
import type { Pose, Update } from './rig'
import { integer, list, num } from './json'

export interface Key {
  time: number
  frame: Json
}

/** 混合片段的键按层连续存放；每层独立定位，不跨层补间。 */
export interface Layer {
  start: number
  keys: Key[]
  duration: number
  time: number
  last: boolean
  weight: number
}

export type Track = Key[] & { layers?: Layer[] }

export function keys(data: unknown, rate?: number) {
  let at = 0
  let previous = -1
  return list(data).map((frame): Key => {
    if (rate && frame.position !== undefined) {
      at = integer(frame.position)
    }
    const time = rate ? at / rate : num(frame.time, 0)
    if (rate) {
      at += integer(frame.duration === undefined ? 1 : frame.duration)
    }
    if (time < 0 || time <= previous || !Number.isFinite(time)) {
      throw new RangeError('Invalid or unordered keyframe time')
    }
    previous = time
    return { time, frame }
  })
}

export function locate(track: Track, time: number): number {
  if (track.layers) {
    let active: Layer | undefined
    for (const layer of track.layers) {
      if (layer.weight > (active?.weight ?? 0)) {
        active = layer
      }
    }
    if (!active) {
      return -1
    }
    const index = locate(active.keys, active.time)
    return index < 0 ? -1 : active.start + index
  }
  const boundary = time + Number.EPSILON * Math.max(time, 1)
  let lo = -1
  let hi = track.length
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1
    if (track[mid]!.time <= boundary) {
      lo = mid
    }
    else {
      hi = mid
    }
  }
  return lo
}

/** 附件切换是离散事件，首帧之前回到绑定姿态。 */
export function selection<T>(track: Key[], initial: T, read: (frame: Json) => T, write: (value: T) => void): Update {
  const values = track.map(k => read(k.frame))
  return (time) => {
    const index = locate(track, time)
    write(index < 0 ? initial : values[index]!)
  }
}

function cubic(t: number, a: number, b: number, c: number, d: number) {
  const s = 1 - t
  return s * s * s * a + 3 * s * t * (s * b + t * c) + t * t * t * d
}

export function curve(frame: Json, index: number, absolute: boolean, start: number, end: number, from: number, to: number) {
  const data = frame.curve
  let x1: number
  let x2: number
  let y1: number
  let y2: number
  if (Array.isArray(data)) {
    const offset = absolute ? index * 4 : 0
    x1 = num(data[offset])
    y1 = num(data[offset + 1])
    x2 = num(data[offset + 2])
    y2 = num(data[offset + 3])
  }
  else {
    x1 = num(data)
    y1 = num(frame.c2, 0)
    x2 = num(frame.c3, 1)
    y2 = num(frame.c4, 1)
  }
  if (absolute) {
    // Spine 4 的控制点是绝对秒数和通道值，不是归一化缓动比例。
    x1 = (x1 - start) / (end - start)
    x2 = (x2 - start) / (end - start)
  }
  else {
    y1 = from + y1 * (to - from)
    y2 = from + y2 * (to - from)
  }
  return (t: number) => {
    let low = 0
    let high = 1
    for (let i = 0; i < 20; i++) {
      const mid = (low + high) / 2
      if (cubic(mid, 0, x1, x2, 1) < t) {
        low = mid
      }
      else {
        high = mid
      }
    }
    return cubic((low + high) / 2, from, y1, y2, to)
  }
}

function rotationDelta(delta: number, turns: number) {
  if (turns) {
    if (turns > 0 && delta >= 0) {
      turns--
    }
    else if (turns < 0 && delta <= 0) {
      turns++
    }
    return delta + turns * 360
  }
  delta %= 360
  return delta > 180 ? delta - 360 : delta < -180 ? delta + 360 : delta
}

interface Channel {
  pose: Pose
  property: keyof Pose
  track: Key[]
  values: number[]
  /** DragonBones 最后一帧是否可跨过循环边界补间。 */
  duration?: number
  absolute?: boolean
  index?: number
  sign?: number
}

/** 把进度曲线编译为可复用的 0..1 映射，空值表示保持前一键。 */
export function easing(frame: Json, absolute: boolean, start: number, end: number, dragon: boolean) {
  if (frame.curve === 'stepped' || end <= start) {
    return undefined
  }
  if (frame.curve !== undefined && frame.curve !== 'linear') {
    return curve(frame, 0, absolute, start, end, 0, 1)
  }
  if (dragon && frame.curve !== 'linear') {
    // DBDT 的曲线是含首尾值的等距采样表，不是贝塞尔控制点。
    const samples = frame.curveSamples
    if (Array.isArray(samples) && samples.length > 1) {
      return (t: number) => {
        const x = t * (samples.length - 1)
        const i = Math.min(Math.floor(x), samples.length - 2)
        return samples[i] + (samples[i + 1] - samples[i]) * (x - i)
      }
    }
    if (frame.tweenEasing === undefined || frame.tweenEasing === 100) {
      return undefined
    }
    const ease = num(frame.tweenEasing)
    if (ease !== 0) {
      return (t: number) => {
        const weight = ease < 0 ? t * t : ease <= 1 ? 1 - (1 - t) ** 2 : (1 - Math.cos(t * Math.PI)) / 2
        return t + (weight - t) * (ease > 1 ? ease - 1 : Math.abs(ease))
      }
    }
  }
  return (t: number) => t
}

/** 同一组绝对值键可供插槽、约束与局部骨骼通道使用。 */
export function numberTrack(track: Track, values: number[], setup: number, absolute = false, index = 0, duration?: number, rotate = false): (time: number, last: boolean) => number {
  if (track.layers) {
    const samples = track.layers.map((layer) => {
      const data = layer.keys.length === values.length ? values : values.slice(layer.start, layer.start + layer.keys.length)
      const sample = numberTrack(layer.keys, data, setup, absolute, index, layer.duration, rotate)
      return () => layer.weight ? (sample(layer.time, layer.last) - setup) * layer.weight : 0
    })
    return () => {
      let value = setup
      for (const delta of samples) {
        value += delta()
      }
      return value
    }
  }
  const segments = track.map(({ frame, time }, i) => {
    const next = track[i + 1]
    const end = next?.time ?? duration
    if (end === undefined || end <= time || track.length === 1 || frame.curve === 'stepped') {
      return undefined
    }
    const from = values[i]!
    let to = values[next ? i + 1 : 0]!
    if (rotate && !absolute) {
      const turns = duration ? num(frame.clockwise ?? frame.tweenRotate, 0) : 0
      to = from + rotationDelta(to - from, turns)
    }
    if (frame.curve !== undefined && frame.curve !== 'linear') {
      return curve(frame, index, absolute, time, end, from, to)
    }
    const rate = easing(frame, absolute, time, end, duration !== undefined)
    return rate && ((t: number) => from + (to - from) * rate(t))
  })
  return (time: number, last: boolean) => {
    const i = locate(track, time)
    if (i < 0) {
      return setup
    }
    const start = track[i]!.time
    const interpolate = segments[i]
    const next = track[i + 1]
    return interpolate && time > start && (next || !last)
      ? interpolate((time - start) / ((next?.time ?? duration!) - start))
      : values[i]!
  }
}

/** 采样始终相对于绑定姿态，不在上一帧的结果上叠加。 */
export function channel({ pose, property, track, values, duration, absolute = false, index = 0, sign = 1 }: Channel): Update {
  const setup = pose[property]
  const scale = property === 'scaleX' || property === 'scaleY'
  const sample = numberTrack(track, values, scale ? 1 : 0, absolute, index, duration, property === 'rotation')
  return (time, last) => {
    const value = sample(time, last)
    pose[property] = scale ? setup * value : setup + sign * value
  }
}
