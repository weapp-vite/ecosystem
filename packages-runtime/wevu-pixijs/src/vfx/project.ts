import type { VfxGraph } from './material'
import type { VfxMotion, VfxParticleWriter } from './motion'
import { compileVfxMaterial } from './material'
import { compileVfxMotion } from './motion'

export type VfxShape = 'glow' | 'spark' | 'ring' | 'star'
export type VfxBlend = 'add' | 'normal'
export interface VfxLayer extends VfxMotion {
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly blend: VfxBlend
  readonly shape: VfxShape
  readonly material: VfxGraph
}
export interface VfxProject {
  readonly kind: 'wevu-vfx'
  readonly version: 1
  readonly width: number
  readonly height: number
  readonly fps: number
  readonly lastFrame: number
  readonly seed: number
  readonly loop: boolean
  /** 从底层到顶层。修改绘制顺序不会改变单个发射器的轨迹。 */
  readonly layers: readonly VfxLayer[]
}
export interface VfxBatch {
  readonly id: string
  readonly shape: VfxShape
  readonly blend: VfxBlend
  readonly start: number
  readonly count: number
}
export interface VfxFrame {
  readonly width: number
  readonly height: number
  readonly frame: number
  /** 每个可见粒子连续八个浮点数：x、y、直径、旋转弧度、R、G、B、透明度。 */
  readonly data: Float32Array
  readonly count: number
  readonly batches: readonly VfxBatch[]
}

interface LayerPlan {
  layer: VfxLayer
  material: ReturnType<typeof compileVfxMaterial>
  motion: ReturnType<typeof compileVfxMotion>
}
interface Plan {
  project: VfxProject
  layers: LayerPlan[]
  capacity: number
}

const plans = new WeakMap<VfxProject, Plan>()
// 历史快照共享不变的轨道，调色和移动节点时不需要重建整条发射计划。
const tracks = new WeakMap<VfxMotion['keys'], { motion: LayerPlan['motion'], fps: number, lastFrame: number, seed: number }>()
const shaders = new WeakMap<VfxGraph, LayerPlan['material']>()

function check(condition: unknown, field: string): asserts condition {
  if (!condition) {
    throw new RangeError(`无效特效：${field}`)
  }
}
function integer(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max
}
function layerSeed(seed: number, id: string) {
  for (let i = 0; i < id.length; i++) {
    seed = Math.imul(seed ^ id.charCodeAt(i), 16777619)
  }
  return seed >>> 0
}
function prepare(input: unknown): Plan {
  if (typeof input === 'string') {
    check(input.length <= 1048576, '项目超过 1 Mi 字符')
    input = JSON.parse(input)
  }
  const source = input as VfxProject
  const previous = plans.get(source)
  if (previous) {
    return previous
  }
  check(source?.kind === 'wevu-vfx' && source.version === 1, '类型或版本')
  const { width, height, fps, lastFrame, seed, loop } = source
  check(integer(width, 1, 4096) && integer(height, 1, 4096), '画面尺寸')
  check(integer(fps, 1, 120) && integer(lastFrame, 1, 1800), '帧率或长度')
  check(integer(seed, 0, 0xFFFFFFFF) && typeof loop === 'boolean', '种子或循环标记')
  check(Array.isArray(source.layers) && integer(source.layers.length, 1, 8), '需要 1–8 个发射器')
  const ids = new Set<string>()
  let capacity = 0
  const layers = Array.from(source.layers, (item: VfxLayer): LayerPlan => {
    check(item && typeof item.id === 'string' && item.id.trim() && item.id.length <= 64 && !ids.has(item.id), '发射器编号为空或重复')
    const { id, name, enabled, blend, shape } = item
    ids.add(id)
    check(typeof name === 'string' && name.trim() && name.length <= 40, '发射器名称')
    check(typeof enabled === 'boolean' && (blend === 'add' || blend === 'normal'), '混合方式')
    check(['glow', 'spark', 'ring', 'star'].includes(shape), '粒子形状')
    const material = shaders.get(item.material) ?? compileVfxMaterial(item.material)
    shaders.set(material.graph, material)
    const key = layerSeed(seed, id)
    const cached = tracks.get(item.keys)
    const track = cached?.motion.motion
    const motion = cached && cached.fps === fps && cached.lastFrame === lastFrame && cached.seed === key
      && track && item.start === track.start && item.end === track.end && item.burst === track.burst && item.life === track.life
      ? cached.motion
      : compileVfxMotion(item, fps, lastFrame, key)
    if (motion !== cached?.motion) {
      tracks.set(motion.motion.keys, { motion, fps, lastFrame, seed: key })
    }
    capacity += motion.capacity
    check(capacity <= 8192, '总粒子容量超过 8192')
    const layer = Object.freeze({ id, name, enabled, blend, shape, material: material.graph, ...motion.motion })
    return { layer, material, motion }
  })
  const project: VfxProject = Object.freeze({ kind: 'wevu-vfx', version: 1, width, height, fps, lastFrame, seed, loop, layers: Object.freeze(layers.map(item => item.layer)) })
  const plan = { project, layers, capacity }
  plans.set(project, plan)
  return plan
}

/** 只接收版本化的纯数据；复制、校验并冻结所有发射器、关键帧和节点连接。 */
export function readVfxProject(input: unknown): VfxProject {
  return prepare(input).project
}

/** 预览和运行共用随机访问采样器。快照借用播放器的数组，下一次采样前消费。 */
export function createVfxPlayer(input: unknown) {
  const { project, layers, capacity } = prepare(input)
  const { width, height, lastFrame, fps } = project
  const data = new Float32Array(capacity * 8)
  const batches = layers.map(({ layer }) => ({ id: layer.id, shape: layer.shape, blend: layer.blend, start: 0, count: 0 }))
  const result = { width, height, frame: 0, data, count: 0, batches }
  const color = new Float32Array(5)
  let clock = 0
  let playing = false
  let elapsed = 0
  let sample = layers[0]!.material.sample
  const write: VfxParticleWriter = (x, y, size, rotation, opacity, age, random) => {
    sample(age, random, elapsed, color)
    const diameter = size * color[4]!
    const alpha = opacity * color[3]!
    if (alpha <= 0 || diameter <= 0) {
      return
    }
    const offset = result.count++ * 8
    data[offset] = x
    data[offset + 1] = y
    data[offset + 2] = diameter
    data[offset + 3] = rotation
    data[offset + 4] = color[0]!
    data[offset + 5] = color[1]!
    data[offset + 6] = color[2]!
    data[offset + 7] = alpha
  }
  function capture(): VfxFrame {
    result.frame = Math.min(lastFrame, clock)
    result.count = 0
    elapsed = result.frame / fps
    for (let i = 0; i < layers.length; i++) {
      const entry = layers[i]!
      const batch = batches[i]!
      batch.start = result.count
      if (entry.layer.enabled) {
        sample = entry.material.sample
        entry.motion.sample(result.frame, write)
      }
      batch.count = result.count - batch.start
    }
    return result
  }
  function seek(frame: number) {
    check(Number.isFinite(frame), '帧位置')
    clock = Math.min(lastFrame, Math.max(0, frame))
    return capture()
  }
  capture()
  return {
    project,
    capacity,
    pose(index: number, frame = result.frame) {
      check(integer(index, 0, layers.length - 1), '图层序号')
      return layers[index]!.motion.pose(frame)
    },
    get frame(): VfxFrame { return result },
    get playing() { return playing },
    seek,
    play() {
      if (!project.loop && clock >= lastFrame) {
        seek(0)
      }
      playing = true
    },
    pause() { playing = false },
    advance(seconds: number): VfxFrame {
      const ticks = seconds * fps
      check(Number.isFinite(ticks) && ticks >= 0, '时间步长')
      if (!playing || ticks === 0) {
        return result
      }
      clock += ticks
      if (project.loop) {
        clock %= lastFrame + 1
      }
      else if (clock >= lastFrame) {
        clock = lastFrame
        playing = false
      }
      return capture()
    },
  }
}

export type VfxPlayer = ReturnType<typeof createVfxPlayer>
