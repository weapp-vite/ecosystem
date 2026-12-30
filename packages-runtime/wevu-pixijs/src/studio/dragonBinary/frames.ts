import type { Json } from '../illustration/json'
import type { Binding } from './mesh'
import type { Sections } from './sections'
import { integer, num, object } from '../illustration/json'
import { check } from './sections'

export interface Clip {
  data: Sections
  duration: number
  intBase: number
  floatBase: number
  frameBase: number
  actions: Json[]
  slots: number
  geometry: Map<number, Binding>
}

function tween({ frames }: Sections, start: number, key: Json) {
  const type = frames.get(start + 1)
  if (type === 0) {
    return
  }
  if (type === 1) {
    key.tweenEasing = 0
    return
  }
  const value = frames.get(start + 2)
  if (type === 2) {
    // 正数省略端点，负数则在文件中显式保存了两端。
    check(value > 0 || value <= -2, 'curve sample count')
    const count = Math.abs(value)
    frames.range(start + 3, count)
    const samples = value > 0 ? [0] : []
    for (let i = 0; i < count; i++) {
      samples.push(frames.get(start + 3 + i) / 10000)
    }
    if (value > 0) {
      samples.push(1)
    }
    key.curveSamples = samples
    return
  }
  check(type >= 3 && type <= 5 && value >= 0 && value <= 100, 'tween')
  key.tweenEasing = type === 3 ? -value / 100 : type === 4 ? value / 100 : 1 + value / 100
}

function order({ data: { frames }, slots }: Clip, start: number) {
  const count = frames.get(start + 1)
  check(count === 0 || count === slots, 'draw order size')
  frames.range(start + 2, count)
  // 二进制记录目标位置上的原插槽；JSON 要求按原插槽升序列出相对位移。
  const zOrder: number[] = []
  for (let i = 0; i < count; i++) {
    const from = frames.get(start + 2 + i)
    check(from >= 0 && from < count && zOrder[from * 2] === undefined, 'draw order')
    zOrder[from * 2] = from
    zOrder[from * 2 + 1] = i - from
  }
  return { zOrder }
}

function color({ colors }: Sections, at: number) {
  return {
    aM: colors.get(at),
    rM: colors.get(at + 1),
    gM: colors.get(at + 2),
    bM: colors.get(at + 3),
    aO: colors.get(at + 4),
    rO: colors.get(at + 5),
    gO: colors.get(at + 6),
    bO: colors.get(at + 7),
  }
}

/** 插槽 FFD 与 Surface 帧只存变化区间，其余分量在同一浮点段中共用前缀和后缀。 */
function deformation(clip: Clip, type: number, target: unknown, info: number, base: number, count: number) {
  const { frameInts: ints, frameFloats: floats } = clip.data
  const binding = clip.geometry.get(ints.address(info))
  const size = ints.get(info + 1)
  const width = ints.get(info + 2)
  const begin = ints.get(info + 3)
  const shared = clip.floatBase + ints.address(info + 4)
  check(binding && binding.geometry.vertices.length === size && width >= 0 && begin >= 0 && begin + width <= size, 'deformation range')
  // 在展开压缩数据前同时核对地址、轨道种类和名称；控制点数量相同不代表可以互换。
  const targets = 'targets' in binding ? binding.targets : undefined
  if (type === 50) {
    check('bone' in binding && binding.bone === target, 'surface target')
  }
  else {
    check(targets?.some(display => display.slot === target || display.name === target), 'deformation target')
  }
  floats.range(shared, size - width)
  floats.range(base, count * width)
  let offset = 0
  let end = size
  while (offset < begin && !floats.get(shared + offset)) {
    offset++
  }
  while (end > begin + width && !floats.get(shared + end - width - 1)) {
    end--
  }
  // 限制高度压缩的异常输入，避免极小文件展开为数十亿个分量。
  check((end - offset) * count <= 2 ** 24, 'expanded deformation size')
  function frame(i: number) {
    const start = base + i * width
    const vertices: number[] = []
    for (let j = offset; j < end; j++) {
      const index = j < begin ? shared + j : j < begin + width ? start + j - begin : shared + j - width
      vertices.push(floats.get(index))
    }
    return { offset, vertices }
  }
  return { targets, frame }
}

const degrees = 180 / Math.PI

function keyReader(clip: Clip, type: number, width: number, base: number) {
  const { frameInts, frameFloats, frames } = clip.data
  const int = clip.intBase + base
  const float = clip.floatBase + base
  function expectWidth(n: number) {
    check(width === n, 'timeline value count')
  }
  switch (type) {
    case 0:
      expectWidth(0)
      return (_: number, at: number) => ({
        actions: frames.values(at + 2, frames.get(at + 1)).map((id) => {
          const action = clip.actions[id]
          check(action, 'action index')
          return action
        }),
      })
    case 1:
      expectWidth(0)
      return (_: number, at: number) => order(clip, at)
    case 10:
      expectWidth(6)
      return (i: number) => {
        const at = float + i * 6
        return {
          transform: {
            x: frameFloats.get(at),
            y: frameFloats.get(at + 1),
            rotate: frameFloats.get(at + 2) * degrees,
            skew: frameFloats.get(at + 3) * degrees,
            scX: frameFloats.get(at + 4),
            scY: frameFloats.get(at + 5),
          },
        }
      }
    case 11:
    case 13:
      expectWidth(2)
      return (i: number) => ({ x: frameFloats.get(float + i * 2), y: frameFloats.get(float + i * 2 + 1) })
    case 12:
      expectWidth(2)
      return (i: number) => ({ rotate: frameFloats.get(float + i * 2) * degrees, skew: frameFloats.get(float + i * 2 + 1) * degrees })
    case 20:
      // 旧式 displayFrame 和新版 Step 轨宽度分别为 0、1，索引都紧跟帧位置。
      check(width === 0 || width === 1, 'display value count')
      return (_: number, at: number) => ({ value: frames.get(at + 1) })
    case 21:
      expectWidth(1)
      return (i: number) => ({ color: color(clip.data, frameInts.address(int + i)) })
    case 23:
    case 24:
    case 60:
      expectWidth(1)
      return (i: number) => ({ value: frameInts.get(int + i) / (type === 23 ? 1 : 100) })
    case 40:
    case 41:
      expectWidth(1)
      return (i: number) => ({ value: frameInts.get(int + i) / 10000 })
    case 42:
      expectWidth(2)
      return (i: number) => ({ x: frameInts.get(int + i * 2) / 10000, y: frameInts.get(int + i * 2 + 1) / 10000 })
    case 30:
      expectWidth(2)
      return (i: number) => ({ bendPositive: frameInts.get(int + i * 2) > 0, weight: frameInts.get(int + i * 2 + 1) / 100 })
    default: throw new RangeError(`Unsupported DragonBones DBDT timeline: ${type}`)
  }
}

export function timeline(clip: Clip, type: number, offset: number, target: unknown) {
  const { timelines, frames } = clip.data
  const scale = integer(timelines.get(offset), 1) / 100
  const shift = (timelines.get(offset + 1) << 16 >> 16) / 100
  const count = integer(timelines.get(offset + 2), 1)
  const width = timelines.get(offset + 3)
  const base = timelines.get(offset + 4)
  timelines.range(offset + 5, count)
  const ffd = type === 22 || type === 50 ? deformation(clip, type, target, clip.intBase + width, clip.floatBase + base, count) : undefined
  const read = ffd?.frame ?? keyReader(clip, type, width, base)
  const keys: Json[] = []
  let previous = -1
  let angle = 0
  for (let i = 0; i < count; i++) {
    const at = clip.frameBase + timelines.get(offset + 5 + i)
    const position = frames.get(at)
    check(position > previous && position <= clip.duration, 'keyframe position')
    if (i === 0 && position) {
      check(type === 0 || type === 1, 'initial keyframe')
      keys.push({ duration: position })
    }
    if (i) {
      keys[keys.length - 1]!.duration = position - previous
    }
    const key: Json = read(i, at)
    if (type !== 0 && type !== 1 && type !== 20) {
      tween(clip.data, at, key)
    }
    if (type === 10 || type === 12) {
      // 导出器已展开旋转圈数，不能再把跨过半圈的跨度截为最短弧。
      const rotation = num(type === 10 ? object(key.transform).rotate : key.rotate)
      if (i && Math.abs(rotation - angle) > 180) {
        keys[i - 1]!.clockwise = Math.sign(rotation - angle)
      }
      angle = rotation
    }
    keys.push(key)
    previous = position
  }
  keys[keys.length - 1]!.duration = clip.duration - previous
  return { frame: keys, scale, offset: shift, targets: ffd?.targets }
}
