import type { DragonBonesOptions2D } from './dragon'
import type { Json } from './json'
import type { RigEvent2D } from './slotTracks/events'
import type { Layer, Track } from './timeline'
import { integer, list, name, named, num, object } from './json'
import { dragonEvents } from './slotTracks/events'
import { keys } from './timeline'

export interface DragonSlots {
  slots: Map<string, Json>
  order: Track
  duration: number
  events: RigEvent2D[]
}

export type Bind = (to: Json, kind: string, source: Json, data?: unknown) => void

const boneKeys = ['frame', 'translateFrame', 'rotateFrame', 'scaleFrame']
const slotKeys = ['displayFrame', 'colorFrame', 'ffd', 'zIndexFrame', 'alphaFrame']

export function scale(track: Json) {
  const value = num(track.scale, 1)
  if (value <= 0) {
    throw new RangeError('Invalid DragonBones scale')
  }
  return value
}

// 独立轨以累计时间为基准。先除以拉伸系数，再加按动画周期计的偏移，最后处理循环。
export function clock(layer: Layer, source: Json, repeats: number) {
  const duration = layer.duration
  const stretch = scale(source)
  const shift = num(source.offset, 0) * duration
  return (elapsed: number, weight: number) => {
    const time = elapsed / stretch + shift
    const tolerance = Math.abs(time) * Number.EPSILON
    const local = time % duration
    layer.weight = weight
    layer.last = repeats > 0 && Math.abs(time) + tolerance >= duration * (repeats - 1)
    layer.time = repeats && Math.abs(time) + tolerance >= repeats * duration
      ? time < 0 ? 0 : duration
      : local < 0 ? local + duration : duration - local <= tolerance ? 0 : local
  }
}

export function compiled(data: unknown): Track {
  return (data ?? []) as Track
}

export function dragonKeys(data: unknown, rate: number, length: number) {
  const result = keys(data, rate)
  if ((result[result.length - 1]?.time ?? 0) > length) {
    throw new RangeError('DragonBones keyframe outside animation')
  }
  return result
}

/** 统一旧式分组轨与通用编号轨。仅独立时钟与混合片段需要额外的采样状态。 */
export function dragonTracks(armature: Json, root: Json | undefined, frameRate: number, repeats: number, { blend, parameterX, parameterY, parameters }: DragonBonesOptions2D = {}, skin?: Json) {
  const bones = new Map<string, Json>()
  const slots = new Map<string, Json>()
  const constraints = new Map<string, Json>()
  const displays = named(skin?.slot)
  const deforms = new Map<Json, Json>()
  const order: Json = {}
  const rate = root ? frameRate / scale(root) : frameRate
  const duration = root ? integer(root.duration ?? 1, 1) / rate : 0
  const events = root ? dragonEvents(root, named(armature.slot), data => dragonKeys(data, rate, duration)) : []
  // 骨与槽位的事件在导入时合并到动作轨，不能按各自的姿态时钟重复派发。
  const action = list(root?.timeline).find(item => (item.type ?? 0) === 0)
  const eventScale = action ? scale(action) : 1
  const eventOffset = num(action?.offset, 0) * duration
  function target(map: Map<string, Json>, item: Json) {
    const key = name(item.name)
    let result = map.get(key)
    if (!result) {
      result = { name: key }
      map.set(key, result)
    }
    return result
  }
  function visit(clip: Json, add: Bind) {
    function deform(item: Json) {
      if (item.skin && item.skin !== (skin?.name || 'default')) {
        return
      }
      // 通用 22 号轨只记录附件名；和旧版 FFD 按实际使用的附件合流。
      for (const [key, slot] of displays) {
        if (!item.slot || item.slot === key) {
          for (const display of list(slot.display)) {
            if ((display.name ?? display.path) === (item.name ?? item.display)) {
              const dest = deforms.get(display) ?? {}
              deforms.set(display, dest)
              add(dest, 'frame', item)
            }
          }
        }
      }
    }
    for (const item of list(clip.bone)) {
      const dest = target(bones, item)
      for (const key of [...boneKeys, 'alphaFrame']) {
        if (item[key]) {
          add(dest, key, item, item[key])
        }
      }
    }
    for (const item of list(clip.slot)) {
      const dest = target(slots, item)
      if (item.displayFrame || item.frame) {
        add(dest, 'displayFrame', item, item.displayFrame ?? item.frame)
      }
      for (const key of ['colorFrame', 'alphaFrame', 'zIndexFrame']) {
        if (item[key]) {
          add(dest, key, item, item[key])
        }
      }
      if (!item.colorFrame && list(item.frame).some(f => f.color || f.colorTransform)) {
        add(dest, 'colorFrame', item)
      }
    }
    for (const item of [...list(clip.constraint), ...list(clip.ik)]) {
      add(target(constraints, item), 'frame', item)
    }
    for (const item of [...list(clip.ffd), ...list(clip.deform)]) {
      deform(item)
    }
    if (clip.zOrder) {
      add(order, 'frame', object(clip.zOrder))
    }
    for (const item of list(clip.timeline)) {
      const type = integer(item.type ?? 0)
      if (type === 0) {
        continue
      }
      if (type === 1) {
        add(order, 'frame', item)
      }
      else if (type === 22) {
        deform(item)
      }
      else if (type === 50) {
        add(target(bones, item), 'surface', item)
      }
      else if (type === 30) {
        add(target(constraints, item), 'frame', item, list(item.frame).map(f => ({ ...f, bendPositive: num(f.x, 1) !== 0, weight: num(f.y, 1) })))
      }
      else if (type >= 40 && type <= 42) {
        if (!blend) {
          throw new RangeError('DragonBones animation tracks require blend: dragonBonesBlend2D')
        }
      }
      else {
        const kind = type === 60 ? 'alphaFrame' : type < 20 ? boneKeys[type - 10] : slotKeys[type - 20]
        if (!kind) {
          throw new RangeError(`Unsupported DragonBones timeline: ${type}`)
        }
        add(target(type < 20 || type === 60 ? bones : slots, item), kind, item)
      }
    }
  }
  let sync
  if (root && blend) {
    sync = blend(named(armature.animation), root, visit, frameRate, repeats, num(parameterX, 0), num(parameterY, 0), parameters)
  }
  else if (root) {
    const clocks: ((elapsed: number, weight: number) => void)[] = []
    visit(root, (to, kind, source, data = source.frame) => {
      if (to[kind]) {
        throw new RangeError(`Duplicate DragonBones channel: ${kind}`)
      }
      const frames = dragonKeys(data, rate, duration)
      if (scale(source) === 1 && !num(source.offset, 0)) {
        to[kind] = frames
      }
      else {
        const layer = { duration, start: 0, keys: frames, time: 0, last: false, weight: 1 }
        clocks.push(clock(layer, source, repeats))
        to[kind] = Object.assign(frames.slice(), { layers: [layer] })
      }
    })
    if (clocks.length) {
      sync = (elapsed: number) => {
        for (const tick of clocks) {
          tick(elapsed, 1)
        }
      }
    }
  }
  return { constraints, bones, slots, order: compiled(order.frame), displays, deforms, duration, events, sync, eventScale, eventOffset }
}
