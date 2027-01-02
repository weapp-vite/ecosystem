import { createVectorKeyframeTrack } from '../keyframeTrack'

interface ShotPose {
  x: number
  y: number
  scale: number
  alpha: number
}

/** 镜头或角色的关键帧。at 为 0–1 的归一化时间，缓动作用于到下一帧的区间。 */
export interface ShotKey extends Readonly<ShotPose> {
  readonly at: number
  readonly ease?: 'linear' | 'smooth' | 'hold'
}

/** 时长以毫秒计；字幕从各自的 at 开始显示，直到下一条或镜头结束。 */
export interface StoryShot {
  readonly duration: number
  readonly camera: readonly ShotKey[]
  readonly actors: readonly { readonly id: string, readonly keys: readonly ShotKey[] }[]
  readonly captions: readonly { readonly at: number, readonly text: string }[]
}

/** 可跨镜头复用的采样结果，角色按项目顺序排列。 */
export interface ShotFrame {
  camera: ShotPose
  actors: (ShotPose & { id: string })[]
  caption: string
  progress: number
}

const checked = new WeakSet<StoryShot>()

function fields(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Expected a story shot object')
  }
  return input as Record<string, unknown>
}

function range(name: string, value: unknown, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`Invalid shot ${name}: expected ${min}..${max}`)
  }
  return value
}

function list<T>(input: unknown, min: number, max: number, read: (item: Record<string, unknown>) => T) {
  if (!Array.isArray(input) || input.length < min || input.length > max) {
    throw new RangeError(`Expected ${min}..${max} shot entries`)
  }
  const result: T[] = []
  for (let i = 0; i < input.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(input, i)) {
      throw new TypeError('Sparse shot list')
    }
    result.push(Object.freeze(read(fields(input[i]))))
  }
  return Object.freeze(result)
}

function time(value: unknown, previous: number) {
  const at = range('at', value, 0, 1)
  if (at <= previous) {
    throw new RangeError('Shot times must increase strictly')
  }
  return at
}

function readKeys(input: unknown): readonly ShotKey[] {
  let previous = -1
  return list<ShotKey>(input, 1, 24, (key) => {
    const at = time(key.at, previous)
    if (previous < 0 && at !== 0) {
      throw new RangeError('Shot tracks must start at zero')
    }
    previous = at
    const { ease } = key
    if (ease !== undefined && ease !== 'linear' && ease !== 'smooth' && ease !== 'hold') {
      throw new TypeError('Invalid shot easing')
    }
    return {
      at,
      x: range('x', key.x, -2, 2),
      y: range('y', key.y, -2, 2),
      scale: range('scale', key.scale, 0.1, 5),
      alpha: range('alpha', key.alpha, 0, 1),
      ...(ease === undefined ? {} : { ease }),
    }
  })
}

/** 校验并冻结独立镜头快照：每轨 1–24 帧，最多 12 个角色和 16 条字幕。 */
export function readStoryShot(input: unknown): StoryShot {
  if (checked.has(input as StoryShot)) {
    return input as StoryShot
  }
  const source = fields(input)
  const duration = range('duration', source.duration, 100, 60000)
  if (!Number.isInteger(duration)) {
    throw new RangeError('Shot duration must be an integer in milliseconds')
  }
  const camera = readKeys(source.camera)
  const ids = new Set<string>()
  const actors = list(source.actors, 0, 12, ({ id, keys }) => {
    if (typeof id !== 'string' || !/^[a-z][\w-]{0,39}$/i.test(id) || id === 'constructor' || id === 'prototype' || ids.has(id)) {
      throw new TypeError('Invalid or duplicate shot actor id')
    }
    ids.add(id)
    return { id, keys: readKeys(keys) }
  })
  let previous = -1
  const captions = list(source.captions, 0, 16, (caption) => {
    const at = time(caption.at, previous)
    previous = at
    const text = typeof caption.text === 'string' ? caption.text.trim() : ''
    if (!text || text.length > 96) {
      throw new RangeError('Shot captions require 1..96 characters')
    }
    return { at, text }
  })
  const shot = Object.freeze({ duration, camera, actors, captions })
  checked.add(shot)
  return shot
}

const easing = {
  smooth: (t: number) => t * t * (3 - 2 * t),
  hold: () => 0,
}

function compileTrack(keys: readonly ShotKey[]) {
  return createVectorKeyframeTrack(keys.map(({ at, x, y, scale, alpha, ease }) => {
    const value = [x, y, scale, alpha]
    return ease && ease !== 'linear' ? { at, value, ease: easing[ease] } : { at, value }
  }))
}

function writePose(out: ShotPose, values: number[]) {
  out.x = values[0]!
  out.y = values[1]!
  out.scale = values[2]!
  out.alpha = values[3]!
}

/** 编译为可任意前后跳转的采样器，不推进时钟。传入同等角色数的结果可原地更新。 */
export function compileStoryShot(source: StoryShot) {
  const { duration, camera, actors, captions } = readStoryShot(source)
  const view = compileTrack(camera)
  const tracks = actors.map(actor => compileTrack(actor.keys))
  const values = [0, 0, 0, 0]
  return {
    sample(ms: number, out?: ShotFrame): ShotFrame {
      if (!Number.isFinite(ms)) {
        throw new RangeError('Shot sample time must be finite')
      }
      const progress = Math.max(0, Math.min(1, ms / duration))
      out ??= { camera: { x: 0, y: 0, scale: 1, alpha: 1 }, actors: [], caption: '', progress }
      out.progress = progress
      writePose(out.camera, view(progress, values))
      for (let i = 0; i < tracks.length; i++) {
        const actor = out.actors[i] ??= { id: '', x: 0, y: 0, scale: 1, alpha: 1 }
        actor.id = actors[i]!.id
        writePose(actor, tracks[i]!(progress, values))
      }
      if (out.actors.length > tracks.length) {
        out.actors.length = tracks.length
      }
      out.caption = ''
      for (let i = captions.length - 1; i >= 0; i--) {
        if (captions[i]!.at <= progress) {
          out.caption = captions[i]!.text
          break
        }
      }
      return out
    },
  }
}
