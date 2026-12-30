import type { Rigid, RigidBody2D } from './rigidTypes'
import { finite, nonnegative } from './rigidTypes'

/** 锚点相对于各自刚体中心，随刚体旋转，默认位于中心。 */
export type JointOptions2D = {
  anchorA?: { x: number, y: number }
  anchorB?: { x: number, y: number }
} & (
  | { type: 'hinge' }
  | { type: 'spring', length: number, stiffness: number, damping: number }
  | { type: 'rope', length: number }
)

export interface Joint2D {
  readonly a: RigidBody2D
  readonly b: RigidBody2D
  readonly type: JointOptions2D['type']
}

export interface Joint extends Joint2D {
  readonly a: Rigid
  readonly b: Rigid
  ax: number
  ay: number
  bx: number
  by: number
  length: number
  stiffness: number
  damping: number
}

export function makeJoint(a: Rigid, b: Rigid, options: JointOptions2D): Joint {
  const { type, anchorA, anchorB } = options
  if (a === b) {
    throw new RangeError('Joint endpoints must be distinct')
  }
  return {
    a,
    b,
    type,
    ax: finite(anchorA?.x ?? 0),
    ay: finite(anchorA?.y ?? 0),
    bx: finite(anchorB?.x ?? 0),
    by: finite(anchorB?.y ?? 0),
    length: type === 'hinge' ? 0 : nonnegative(options.length),
    stiffness: type === 'spring' ? nonnegative(options.stiffness) : 0,
    damping: type === 'spring' ? nonnegative(options.damping) : 0,
  }
}

export function solveJoint(joint: Joint, dt: number, pass: number): void {
  const { a, b, type, length } = joint
  const inverse = a.inverse + b.inverse
  if (!inverse || (type === 'spring' && pass !== 0)) {
    return
  }

  const ax = a.cos * joint.ax - a.sin * joint.ay
  const ay = a.sin * joint.ax + a.cos * joint.ay
  const bx = b.cos * joint.bx - b.sin * joint.by
  const by = b.sin * joint.bx + b.cos * joint.by
  const dx = b.x - a.x + bx - ax
  const dy = b.y - a.y + by - ay
  const vx = b.vx - a.vx - b.angularVelocity * by + a.angularVelocity * ay
  const vy = b.vy - a.vy + b.angularVelocity * bx - a.angularVelocity * ax
  const ia = a.inertiaInverse
  const ib = b.inertiaInverse
  let px: number
  let py: number
  let correction = 0

  if (type === 'hinge' || (type === 'rope' && length === 0)) {
    // 同时消除两个轴的锚点相对速度，保留绕锚点的自由转动。
    const xx = inverse + ia * ay * ay + ib * by * by
    const xy = -ia * ax * ay - ib * bx * by
    const yy = inverse + ia * ax * ax + ib * bx * bx
    const det = xx * yy - xy * xy
    px = (yy * vx - xy * vy) / det
    py = (xx * vy - xy * vx) / det
    correction = 1 / inverse
  }
  else {
    const distance = Math.hypot(dx, dy)
    const stretch = distance - length
    if (type === 'rope' && stretch < 0) {
      return
    }
    // 弹簧两端重合时，沿锚点分离方向施加阻尼。
    const scale = distance || Math.hypot(vx, vy)
    const nx = scale ? (distance ? dx : vx) / scale : 1
    const ny = scale ? (distance ? dy : vy) / scale : 0
    const ra = ax * ny - ay * nx
    const rb = bx * ny - by * nx
    const effectiveInverse = inverse + ia * ra * ra + ib * rb * rb
    const speed = vx * nx + vy * ny
    let impulse: number
    if (type === 'spring') {
      // 隐式积分弹力和阻尼，避免刚度大时显式步进注入能量。
      const drag = dt * (joint.damping + dt * joint.stiffness)
      impulse = (dt * joint.stiffness * stretch + drag * speed) / (1 + drag * effectiveInverse)
    }
    else {
      impulse = Math.max(0, speed) / effectiveInverse
      correction = stretch / distance / inverse
    }
    px = impulse * nx
    py = impulse * ny
  }

  a.vx += px * a.inverse
  a.vy += py * a.inverse
  a.angularVelocity += (ax * py - ay * px) * ia
  b.vx -= px * b.inverse
  b.vy -= py * b.inverse
  b.angularVelocity -= (bx * py - by * px) * ib
  if (correction) {
    a.x += dx * correction * a.inverse
    a.y += dy * correction * a.inverse
    b.x -= dx * correction * b.inverse
    b.y -= dy * correction * b.inverse
  }
}
