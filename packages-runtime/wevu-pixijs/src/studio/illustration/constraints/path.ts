import type { Json } from '../json'
import type { Bone, Matrix, Update } from '../rig'
import type { Key } from '../timeline'
import type { Joint } from './ik'
import { num } from '../json'
import { numberTrack } from '../timeline'
import { rotate } from './ik'
import { determinant, rad, recover, wrap } from './world'

/** 当前插槽选中的路径。更新后 positions 是画布坐标，lengths 是绑定姿态下各段的累计长度。 */
export interface RigPath {
  positions: Float32Array
  update: Update
  closed: boolean
  constantSpeed: boolean
  lengths?: readonly number[]
}

/** 返回距离所在的段，恰好在节点上时取左侧切线。允许倒序取样和跨圈跳转。 */
function segment(lengths: readonly number[], count: number, distance: number) {
  let low = 0
  let high = count - 1
  while (low < high) {
    const mid = (low + high) >>> 1
    if (lengths[mid]! < distance) {
      low = mid + 1
    }
    else {
      high = mid
    }
  }
  return low
}

function fraction(lengths: readonly number[], index: number, distance: number) {
  const start = index ? lengths[index - 1]! : 0
  const span = lengths[index]! - start
  return span ? (distance - start) / span : 0
}

/** 每个约束只保留一份弧长工作区；先定位曲线，再细分命中段，避免展开整条路径。 */
class PathSampler {
  x = 0
  y = 0
  angle = 0
  private readonly curves: number[] = []
  private readonly steps: number[] = []
  private lengths: readonly number[] = this.curves
  private count = 0
  private current = -1

  prepare(path: RigPath) {
    const { positions, closed, constantSpeed, lengths } = path
    this.count = positions.length / 6 - (closed ? 0 : 1)
    if (this.count < 1 || !Number.isInteger(this.count)) {
      throw new RangeError('Invalid Spine path vertex count')
    }
    this.current = -1
    if (!constantSpeed && lengths) {
      // 打开的路径可能另带一个未使用的尾值，只检查真正参与采样的段。
      if (lengths !== this.lengths) {
        let previous = 0
        for (let i = 0; i < this.count; i++) {
          const length = lengths[i]
          if (length === undefined || !Number.isFinite(length) || length < previous) {
            throw new RangeError('Invalid Spine path cumulative lengths')
          }
          previous = length
        }
        this.lengths = lengths
      }
    }
    else {
      this.lengths = this.curves
      let length = 0
      for (let i = 0; i < this.count; i++) {
        length += this.measure(positions, i, 4)
        this.curves[i] = length
      }
    }
    return this.lengths[this.count - 1]!
  }

  private measure(points: Float32Array, index: number, count: number, steps?: number[]) {
    let x = points[index * 6 + 2]!
    let y = points[index * 6 + 3]!
    let length = 0
    for (let i = 1; i <= count; i++) {
      this.cubic(points, index, i / count, false)
      length += Math.hypot(this.x - x, this.y - y)
      if (steps) {
        steps[i - 1] = length
      }
      x = this.x
      y = this.y
    }
    return length
  }

  private cubic(points: Float32Array, index: number, t: number, tangent: boolean) {
    // 每组三个点是入手柄、节点、出手柄。开路径不读两端的外手柄，闭路径的最后一段绕回首组。
    const i = index * 6 + 2
    const j = (i + 4) % points.length
    const x0 = points[i]!
    const y0 = points[i + 1]!
    const x1 = points[i + 2]!
    const y1 = points[i + 3]!
    const x2 = points[j]!
    const y2 = points[j + 1]!
    const x3 = points[j + 2]!
    const y3 = points[j + 3]!
    const s = 1 - t
    this.x = s ** 3 * x0 + 3 * s * t * (s * x1 + t * x2) + t ** 3 * x3
    this.y = s ** 3 * y0 + 3 * s * t * (s * y1 + t * y2) + t ** 3 * y3
    if (tangent) {
      let dx = s * s * (x1 - x0) + 2 * s * t * (x2 - x1) + t * t * (x3 - x2)
      let dy = s * s * (y1 - y0) + 2 * s * t * (y2 - y1) + t * t * (y3 - y2)
      if (!dx && !dy) {
        // 端点手柄收缩到节点时，沿另一个手柄或弦的方向延长。
        dx = t === 0 ? x2 - x0 : x3 - x1
        dy = t === 0 ? y2 - y0 : y3 - y1
      }
      this.angle = dx || dy ? Math.atan2(dy, dx) : Math.atan2(y3 - y0, x3 - x0)
    }
  }

  sample(path: RigPath, distance: number, tangent: boolean) {
    const { positions, closed, constantSpeed } = path
    const length = this.lengths[this.count - 1]!
    if (closed) {
      distance = length ? distance % length : 0
      if (distance < 0) {
        distance += length
      }
    }
    else if (distance < 0 || distance > length) {
      const before = distance < 0
      this.cubic(positions, before ? 0 : this.count - 1, before ? 0 : 1, true)
      const extra = before ? distance : distance - length
      this.x += Math.cos(this.angle) * extra
      this.y += Math.sin(this.angle) * extra
      return
    }
    const index = segment(this.lengths, this.count, distance)
    let t = fraction(this.lengths, index, distance)
    if (constantSpeed && t > 0 && t < 1) {
      if (index !== this.current) {
        this.measure(positions, index, 10, this.steps)
        this.current = index
      }
      const offset = t * this.steps[9]!
      const step = segment(this.steps, 10, offset)
      t = (step + fraction(this.steps, step, offset)) / 10
    }
    this.cubic(positions, index, t, tangent)
  }
}

function weights(data: Json) {
  const x = num(data.mixX ?? data.translateMix, 1)
  return { rotation: num(data.mixRotate ?? data.rotateMix, 1), x, y: num(data.mixY, x) }
}

function advance(mode: string, gap: number, { world, length }: Bone) {
  if (mode === 'percent') {
    return gap
  }
  const scale = Math.hypot(world.a, world.b)
  if (mode === 'proportional') {
    return gap * length * scale
  }
  if (!length) {
    return gap
  }
  return (mode === 'length' ? length + gap : gap) * scale
}

/** 刚性链把下一骨的起点拉回本骨尖端；柔性链沿局部 X 轴伸缩，保留切变与镜像。 */
function fitChain(bone: Bone, next: PathSampler, dx: number, dy: number, angle: number, mix: number, scale: boolean) {
  const { world, length } = bone
  const size = length * Math.hypot(world.a, world.b)
  if (scale) {
    if (size) {
      const factor = 1 + (Math.hypot(dx, dy) / size - 1) * mix
      world.a *= factor
      world.b *= factor
    }
  }
  else {
    next.x += (size * Math.cos(angle) - dx) * mix
    next.y += (size * Math.sin(angle) - dy) * mix
  }
}

/** 编译路径距离、间距和逐轴混合轨道。按本次选择的附件和变形求解，不回写原始骨骼姿态。 */
export function pathConstraint(source: Json, tracks: Json, timeline: (v: unknown) => Key[], modern: boolean, path: () => RigPath | undefined, chain: Joint[], target?: Matrix): Update {
  const positionMode = String(source.positionMode ?? 'percent').toLowerCase()
  const spacingMode = String(source.spacingMode ?? 'length').toLowerCase()
  const rotateMode = String(source.rotateMode ?? 'tangent').toLowerCase()
  if (!['percent', 'fixed'].includes(positionMode) || !['length', 'fixed', 'percent', 'proportional'].includes(spacingMode) || !['tangent', 'chain', 'chainscale'].includes(rotateMode)) {
    throw new RangeError('Unknown Spine path constraint mode')
  }
  const tangent = rotateMode === 'tangent'
  const rotation = -num(source.rotation, 0) * rad
  const attachTip = rotateMode === 'chain' && !rotation
  const distanceTrack = (key: string) => {
    const track = timeline(tracks[key])
    return numberTrack(track, track.map(({ frame }) => num(frame.value ?? frame[key], 0)), num(source[key], 0), modern)
  }
  const position = distanceTrack('position')
  const spacing = distanceTrack('spacing')
  const mix = timeline(tracks.mix)
  const setup = weights(source)
  const values = mix.map(key => weights(key.frame))
  const weight = (key: keyof typeof setup, index: number) => numberTrack(mix, values.map(value => value[key]), setup[key], modern, index)
  const turn = weight('rotation', 0)
  const moveX = weight('x', 1)
  const moveY = weight('y', 2)
  const sampler = new PathSampler()
  const scratch = { ...chain[0]!.bone.world }
  return (time, last) => {
    const active = path()
    if (!active) {
      return
    }
    const r = turn(time, last)
    const x = moveX(time, last)
    const y = moveY(time, last)
    if (!r && !x && !y) {
      return
    }
    active.update(time, last)
    const total = sampler.prepare(active)
    const offset = target && determinant(target) < 0 ? -rotation : rotation
    let distance = position(time, last) * (positionMode === 'percent' ? total : 1)
    let gap = spacing(time, last)
    if (spacingMode === 'percent') {
      gap *= total
    }
    else if (spacingMode === 'proportional') {
      let sum = 0
      for (let i = 0; i < chain.length - (tangent ? 1 : 0); i++) {
        const { length, world } = chain[i]!.bone
        sum += length * Math.hypot(world.a, world.b)
      }
      gap *= sum ? total / sum : 0
    }
    sampler.sample(active, distance, tangent && !!r)
    for (let i = 0; i < chain.length; i++) {
      const { bone } = chain[i]!
      const { world } = bone
      const { x: px, y: py } = sampler
      let angle = sampler.angle
      world.x += (px - world.x) * x
      world.y += (py - world.y) * y
      if (i + 1 < chain.length || (!tangent && r)) {
        const step = advance(spacingMode, gap, bone)
        distance += step
        sampler.sample(active, distance, !!r && (tangent || !step))
        if (r && !tangent) {
          const dx = sampler.x - px
          const dy = sampler.y - py
          angle = step ? Math.atan2(dy, dx) : sampler.angle
          if (attachTip || rotateMode === 'chainscale') {
            fitChain(bone, sampler, dx, dy, angle, r, rotateMode === 'chainscale')
          }
        }
      }
      if (r) {
        rotate(world, wrap(angle + offset - Math.atan2(world.b, world.a)) * r)
      }
    }
    for (const { bone, pose } of chain) {
      recover(bone, pose, scratch)
    }
  }
}
