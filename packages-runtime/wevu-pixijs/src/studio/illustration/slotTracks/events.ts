import type { Json } from '../json'
import type { Key } from '../timeline'
import { integer, list, name, named, num, object, required } from '../json'

/** 单轮动画中的命名事件。音效只提供元数据，不主动播放。 */
export interface RigEvent2D {
  readonly name: string
  /** 相对本轮起点的秒数。 */
  readonly time: number
  readonly type: 'frame' | 'sound'
  /** Spine 的单值数据，已合并骨架上的默认值。 */
  readonly int?: number
  readonly float?: number
  readonly string?: string | null
  readonly audio?: string
  readonly volume?: number
  readonly balance?: number
  /** DragonBones 的目标和用户数据。 */
  readonly bone?: string
  readonly slot?: string
  readonly ints?: readonly number[]
  readonly floats?: readonly number[]
  readonly strings?: readonly string[]
}

function text(value: unknown) {
  if (typeof value !== 'string') {
    throw new TypeError('Expected an event string')
  }
  return value
}

/** 同一时刻可有多个事件，不能按普通关键帧的严格递增规则去重。 */
export function spineEvents(source: Json, clip: Json, timeline: (data: unknown) => Key[]) {
  const frames = list(clip.events)
  if (!frames.length) {
    return []
  }
  const definitions = Array.isArray(source.events) ? named(source.events) : new Map(Object.entries(object(source.events ?? {})))
  const events = frames.map((frame): RigEvent2D => {
    const time = num(frame.time, 0)
    if (time < 0) {
      throw new RangeError('Invalid Spine event time')
    }
    const key = name(frame.name)
    const defaults: Json = source.events === undefined ? {} : object(required(definitions, key))
    const string = frame.string === undefined ? defaults.string : frame.string
    const audio = frame.audio ?? defaults.audio
    return {
      name: key,
      time,
      type: 'frame',
      int: integer(frame.int ?? defaults.int ?? 0, Number.MIN_SAFE_INTEGER),
      float: num(frame.float ?? defaults.float, 0),
      string: string == null ? null : text(string),
      ...(audio == null
        ? {}
        : {
            audio: name(audio),
            volume: num(frame.volume ?? defaults.volume, 1),
            balance: num(frame.balance ?? defaults.balance, 0),
          }),
    }
  })
  events.sort((a, b) => a.time - b.time)
  // Spine 动画长度由最后一个键决定，包含只有事件、没有骨骼轨的动画。
  timeline([events[events.length - 1]])
  return events
}

function payload<T>(data: unknown, read: (v: unknown) => T): T[] {
  if (!Array.isArray(data)) {
    throw new TypeError('Expected a DragonBones event array')
  }
  return data.map(value => read(value))
}

function actions(events: RigEvent2D[], data: unknown, time: number, fallback: 'frame' | 'sound' | 'play', bone?: unknown, slot?: unknown) {
  if (data === undefined) {
    return
  }
  for (const entry of Array.isArray(data) ? data : [data]) {
    const action: Json = typeof entry === 'string' ? { name: entry } : object(entry)
    const kind = action.type ?? fallback
    if (action.gotoAndPlay !== undefined || kind === 'play' || kind === 0) {
      continue
    }
    const sound = kind === 'sound' || kind === 11
    if (!sound && kind !== 'frame' && kind !== 10) {
      throw new RangeError('Invalid DragonBones event type')
    }
    const targetBone = action.bone ?? bone
    const targetSlot = action.slot ?? slot
    events.push({
      name: name(action.name),
      time,
      type: sound ? 'sound' : 'frame',
      ...(targetBone === undefined ? {} : { bone: name(targetBone) }),
      ...(targetSlot === undefined ? {} : { slot: name(targetSlot) }),
      ...(action.ints === undefined ? {} : { ints: payload(action.ints, v => integer(v, Number.MIN_SAFE_INTEGER)) }),
      ...(action.floats === undefined ? {} : { floats: payload(action.floats, num) }),
      ...(action.strings === undefined ? {} : { strings: payload(action.strings, text) }),
    })
  }
}

/** 合并动画、骨骼和显示帧上的事件；播放指令不是用户事件。 */
export function dragonEvents(clip: Json, slots: Map<string, Json>, timeline: (data: unknown) => Key[]) {
  const events: RigEvent2D[] = []
  function collect(data: unknown, bone?: unknown, slot?: unknown) {
    const frames = list(data)
    if (!frames.some(f => f.event !== undefined || f.events !== undefined || f.sound !== undefined || f.action !== undefined || f.actions !== undefined)) {
      return
    }
    // 零时长事件与后一个键同拍。只合并计时输入，不合并或丢弃同拍的事件。
    const grouped = frames.some(f => f.duration === 0)
      ? frames.filter((f, i) => f.duration !== 0 || i === frames.length - 1)
      : frames
    const track = timeline(grouped)
    let index = 0
    for (const frame of frames) {
      const time = track[index]!.time
      if (frame.duration !== 0) {
        index++
      }
      actions(events, frame.event, time, 'frame', bone, slot)
      actions(events, frame.sound, time, 'sound', bone, slot)
      actions(events, frame.action, time, 'play', bone, slot)
      actions(events, frame.events, time, 'frame', bone, slot)
      actions(events, frame.actions, time, 'play', bone, slot)
    }
  }
  collect(clip.frame)
  for (const bone of list(clip.bone)) {
    collect(bone.frame, bone.name)
  }
  for (const slot of list(clip.slot)) {
    collect(slot.displayFrame ?? slot.frame, required(slots, slot.name).parent, slot.name)
  }
  for (const track of list(clip.timeline)) {
    if ((track.type ?? 0) === 0) {
      collect(track.frame)
    }
    else if (track.type === 10) {
      collect(track.frame, track.name)
    }
    else if (track.type === 20) {
      collect(track.frame, required(slots, track.name).parent, track.name)
    }
  }
  return events.sort((a, b) => a.time - b.time)
}
