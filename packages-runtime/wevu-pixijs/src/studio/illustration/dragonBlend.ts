import type { Bind } from './dragonTracks'
import type { Json } from './json'
import type { Key, Layer, Track } from './timeline'
import { clock, compiled, dragonKeys, scale } from './dragonTracks'
import { integer, list, name, named, num, required } from './json'
import { dragonPose } from './pose'
import { numberTrack } from './timeline'

interface Child {
  x: number
  y: number
  progress?: () => number
  weight?: () => number
  parameter?: () => number
  parameterY?: () => number
  sample: (progress: number, weight: number, x: number, y: number) => void
}

type Plane = (children: Child[]) => (x: number, y: number) => Float64Array

function bindClip(clip: Json, bind: (clip: Json, add: Bind) => void, frameRate: number, repeats: number) {
  const rate = frameRate / scale(clip)
  const duration = integer(clip.duration ?? 1, 1) / rate
  const ticks: ((time: number, weight: number) => void)[] = []
  const written = new Set<Track>()
  function layer(source: Json, frames: Key[], start: number): Layer {
    const state = { start, keys: frames, duration, time: 0, last: false, weight: 1 }
    ticks.push(clock(state, source, repeats))
    return state
  }
  function append(to: Json, kind: string, source: Json, frames: Key[]) {
    const track = compiled(to[kind])
    if (written.has(track)) {
      throw new RangeError(`Duplicate DragonBones channel: ${kind}`)
    }
    written.add(track)
    track.layers ??= []
    track.layers.push(layer(source, frames, track.length))
    for (const frame of frames) {
      track.push(frame)
    }
    to[kind] = track
  }
  const bones = named(clip.bone)
  bind(clip, (to, kind, source, data = source.frame) => {
    const frames = dragonKeys(data, rate, duration)
    if (!frames.length) {
      return
    }
    // 旧版整帧与其他片段的拆分通道必须在同一局部空间混合。
    if (kind === 'frame' && (source.type === 10 || bones.get(String(source.name)) === source)) {
      const poses = frames.map(key => dragonPose(key.frame))
      for (const channel of ['translateFrame', 'rotateFrame', 'scaleFrame']) {
        append(to, channel, source, frames.map(({ time, frame }, i) => {
          const pose = poses[i]!
          const xy = channel === 'scaleFrame' ? { x: pose.scaleX, y: pose.scaleY } : channel === 'rotateFrame' ? { rotate: pose.rotation, skew: pose.shearY } : { x: pose.x, y: pose.y }
          return { time, frame: { ...frame, ...xy } }
        }))
      }
    }
    else {
      append(to, kind, source, frames)
    }
  })
  function control(item: Json, setup: number) {
    const frames = dragonKeys(item.frame, rate, duration)
    const state = layer(item, frames, 0)
    return (property: string) => {
      const sample = numberTrack(frames, frames.map(k => num(k.frame[property], setup)), setup, false, 0, duration)
      return () => sample(state.time, state.last)
    }
  }
  function update(time: number, weight: number) {
    for (const tick of ticks) {
      tick(time, weight)
    }
  }
  return { update, duration, control }
}

function bindGraph(animations: Map<string, Json>, root: Json, bind: (clip: Json, add: Bind) => void, frameRate: number, repeats: number, plane?: Plane) {
  const path = new Set<Json>()
  let count = 0
  function visit(clip: Json): Child['sample'] {
    if (path.has(clip) || path.size >= 64 || ++count > 4096) {
      throw new RangeError('Cyclic or excessive DragonBones animation graph')
    }
    path.add(clip)
    const node = bindClip(clip, bind, frameRate, clip === root ? repeats : 1)
    const type = String(clip.blendType ?? 'none').toLowerCase()
    const linear = type === '1d' || type === '1'
    const spatial = type === '2d' || type === '2' ? plane : undefined
    if (!linear && !spatial && type !== 'none' && type !== '0') {
      throw new RangeError(`Unsupported DragonBones blend: ${type}`)
    }
    const targets = new Map<string, Child>()
    for (const item of list(clip.timeline)) {
      if (item.type !== 40 && item.type !== 41 && item.type !== 42) {
        continue
      }
      const key = name(item.name)
      let child = targets.get(key)
      if (!child) {
        child = { x: 0, y: 0, sample: visit(required(animations, key)) }
        targets.set(key, child)
      }
      const field = item.type === 40 ? 'progress' : item.type === 41 ? 'weight' : 'parameter'
      if (child[field]) {
        throw new RangeError(`Duplicate DragonBones ${field}: ${key}`)
      }
      const axis = node.control(item, field === 'weight' ? 1 : 0)
      if (field === 'progress') {
        child.x = num(item.x, 0)
        if (spatial) {
          child.y = num(item.y, 0)
        }
      }
      child[field] = axis(field === 'parameter' ? 'x' : 'value')
      if (plane && field === 'parameter') {
        child.parameterY = axis('y')
      }
    }
    path.delete(clip)
    const children = Array.from(targets.values())
    if (linear) {
      children.sort((a, b) => a.x - b.x)
      if (children.some((child, i) => i && child.x === children[i - 1]!.x)) {
        throw new RangeError('Duplicate DragonBones blend position')
      }
    }
    const project = spatial?.(children)
    return (progress, weight, x, y) => {
      node.update(clip === root ? progress : progress * node.duration, weight)
      const weights = project?.(x, y)
      for (let i = 0; i < children.length; i++) {
        const child = children[i]!
        let influence = weights ? weight * weights[i]! : weight
        if (linear) {
          const adjacent = children[x < child.x ? i - 1 : i + 1]
          if (adjacent) {
            influence *= Math.max(0, (adjacent.x - x) / (adjacent.x - child.x))
          }
        }
        // 子动画处于暂停态，没有进度轨时保持首帧；只有根片段派发事件。
        child.sample(child.progress?.() ?? 0, influence * (child.weight?.() ?? 1), child.parameter?.() ?? 0, child.parameterY?.() ?? 0)
      }
    }
  }
  return visit(root)
}

/** 共用片段图与参数时钟，二维投影仅由扩展入口注入。 */
export function createBlend(plane?: Plane) {
  return (animations: Map<string, Json>, root: Json, bind: (clip: Json, add: Bind) => void, frameRate: number, repeats: number, parameterX: number, parameterY = 0, control?: () => readonly [number, number]) => {
    const sample = bindGraph(animations, root, bind, frameRate, repeats, plane)
    return (elapsed: number) => {
      if (control) {
        const point = control()
        parameterX = point[0]
        parameterY = point[1]
      }
      sample(elapsed, 1, num(parameterX), num(parameterY))
    }
  }
}

/** 传给 createDragonBones2D 的 blend 选项，按进度、权重和一维参数轨驱动子动画。 */
export const dragonBonesBlend2D = /* @__PURE__ */ createBlend()
