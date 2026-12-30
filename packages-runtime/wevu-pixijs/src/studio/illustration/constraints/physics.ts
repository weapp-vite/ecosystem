import type { Json } from '../json'
import type { Update } from '../rig'
import type { Key } from '../timeline'
import type { Joint } from './ik'
import { integer, num } from '../json'
import { locate, numberTrack } from '../timeline'
import { rotate } from './ik'
import { recover, wrap } from './world'

interface Spring {
  offset: number
  velocity: number
}

function advance(axis: Spring, force: number, strength: number, impulse: number, step: number, retention: number) {
  axis.velocity += (force - strength * axis.offset) * impulse
  axis.offset += axis.velocity * step
  axis.velocity *= retention
}

/**
 * Spine 4.2 的时序约束，不是按时间直接求值的解析曲线。每次输入重新计算的动画世界矩阵；
 * 首帧、回退或跨过 reset 键时以当前姿态重新起算。暂停只重施偏移，单次最多补算 32 步。
 * 各实例独立保存弹簧状态；局部结果只写求解器的工作姿态，不回写动画。
 */
export function physicsConstraint(source: Json, tracks: Json, timeline: (v: unknown) => Key[], joint: Joint, referenceScale: number): Update {
  function parameter(key: string, fallback: number) {
    const setup = num(source[key], fallback)
    const track = timeline(tracks[key])
    return track.length ? numberTrack(track, track.map(k => num(k.frame.value, 0)), setup, true) : () => setup
  }
  const inertia = parameter('inertia', 1)
  const strength = parameter('strength', 100)
  const damping = parameter('damping', 1)
  const mass = parameter('mass', 1)
  const wind = parameter('wind', 0)
  const gravity = parameter('gravity', 0)
  const mix = parameter('mix', 1)
  const resets = timeline(tracks.reset)
  const step = 1 / integer(source.fps === undefined ? 60 : source.fps, 1)
  const limit = Math.max(0, num(source.limit, 5000))
  const x = num(source.x, 0)
  const y = num(source.y, 0)
  const rotation = num(source.rotate, 0)
  const shear = num(source.shearX, 0)
  const scale = num(source.scaleX, 0)
  if (num(referenceScale) <= 0) {
    throw new RangeError('Physics reference scale must be positive')
  }
  const { bone, pose } = joint
  const useTip = bone.length > 0 && !!(rotation || shear || scale)
  const scratch = { ...bone.world }
  const horizontal = { offset: 0, velocity: 0 }
  const vertical = { offset: 0, velocity: 0 }
  const swing = { offset: 0, velocity: 0 }
  const stretch = { offset: 0, velocity: 0 }
  const axes = [horizontal, vertical, swing, stretch]
  let previous = -1
  let resetIndex = -1
  let remainder = 0
  let originX = 0
  let originY = 0
  let angle = 0
  let length = 0

  function move(lag: number, weight: number, distance: number, nextAngle: number, nextLength: number) {
    // 惯性连续响应骨骼移动，limit 限制可传入的移动速度，不裁剪风和重力。
    const dx = Math.max(-distance, Math.min(distance, originX - bone.world.x))
    const dy = Math.max(-distance, Math.min(distance, originY - bone.world.y))
    if (x) {
      horizontal.offset += dx * lag
    }
    if (y) {
      vertical.offset += dy * lag
    }
    if (!length || !nextLength) {
      return
    }
    // 根部已抵消的平移不能再次作用在骨尖。余量沿骨轴投影为伸缩，横向分量驱动摆动。
    const u = dx * (1 - x * weight * lag)
    const v = dy * (1 - y * weight * lag)
    const direction = angle + swing.offset * (rotation + shear) * weight
    const cos = Math.cos(direction)
    const sin = Math.sin(direction)
    const axial = u * cos + v * sin
    if (scale) {
      stretch.offset += (axial + (length - nextLength) * (1 + stretch.offset)) * lag / nextLength
    }
    if (rotation || shear) {
      const turn = Math.atan2(v * cos - u * sin, length + axial)
      swing.offset += wrap(angle - nextAngle + turn) * lag
    }
  }

  function integrate(time: number, elapsed: number, last: boolean) {
    remainder += elapsed
    const count = Math.floor(remainder / step + 1e-9)
    remainder = Math.max(0, remainder - count * step)
    for (let i = count - 1; i >= 0; i--) {
      const at = time - remainder - i * step
      const k = Math.max(0, strength(at, last))
      // 限制单步的回复冲量，避免低帧率或极小质量使离散弹簧发散。
      const impulse = step / Math.max(1e-6, mass(at, last), k * step * step * 0.5)
      const retention = Math.min(1, Math.max(0, damping(at, last))) ** (60 * step)
      const fx = wind(at, last)
      const fy = gravity(at, last) // 画布 Y 向下，正重力也向下。
      if (x) {
        advance(horizontal, fx * referenceScale, k, impulse, step, retention)
      }
      if (y) {
        advance(vertical, fy * referenceScale, k, impulse, step, retention)
      }
      if (length) {
        const direction = angle + swing.offset * (rotation + shear) * mix(at, last)
        const cos = Math.cos(direction)
        const sin = Math.sin(direction)
        if (scale) {
          advance(stretch, fx * cos + fy * sin, k, impulse, step, retention)
        }
        if (rotation || shear) {
          advance(swing, (fy * cos - fx * sin) * length / referenceScale, k, impulse, step, retention)
        }
      }
    }
  }

  return (time, last) => {
    const m = bone.world
    const weight = mix(time, last)
    const index = locate(resets, time)
    const reset = previous < 0 || time < previous || index !== resetIndex || !weight
    const elapsed = Math.min(time - previous, 32 * step)
    const nextLength = useTip ? bone.length * Math.hypot(m.a, m.b) : 0
    const nextAngle = nextLength ? Math.atan2(m.b, m.a) : 0
    if (reset) {
      for (const axis of axes) {
        axis.offset = axis.velocity = 0
      }
      remainder = 0
    }
    else if (elapsed > 0) {
      move(inertia(time, last), weight, limit * elapsed, nextAngle, nextLength)
    }
    originX = m.x
    originY = m.y
    length = nextLength
    angle = nextAngle
    previous = time
    resetIndex = index
    if (reset) {
      return
    }
    if (elapsed > 0) {
      integrate(time, elapsed, last)
    }
    // 未产生偏移时不做矩阵分解，保留原有的多圈局部旋转。
    if (!horizontal.offset && !vertical.offset && !(length && (swing.offset || stretch.offset))) {
      return
    }
    m.x += horizontal.offset * x * weight
    m.y += vertical.offset * y * weight
    if (length) {
      const turn = swing.offset * weight
      if (rotation && turn) {
        rotate(m, turn * rotation)
      }
      if (shear && turn) {
        const cos = Math.cos(turn * shear)
        const sin = Math.sin(turn * shear)
        const a = m.a
        m.a = a * cos - m.b * sin
        m.b = a * sin + m.b * cos
      }
      const factor = 1 + stretch.offset * scale * weight
      m.a *= factor
      m.b *= factor
    }
    recover(bone, pose, scratch)
  }
}
