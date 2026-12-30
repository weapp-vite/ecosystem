import type { Bone, Matrix, Pose } from '../rig'
import { basis, compose, determinant, rad, recover, wrap } from './world'

export interface Joint {
  bone: Bone
  pose: Pose
}

export interface IK {
  mix: number
  bend: number
  softness: number
  compress: boolean
  stretch: boolean
  uniform: boolean
  dragon: boolean
}

function acos(value: number) {
  return Math.acos(Math.max(-1, Math.min(1, value)))
}

export function rotate(m: Matrix, delta: number) {
  const { a, b, c, d } = m
  const x = Math.cos(delta)
  const y = Math.sin(delta)
  m.a = a * x - b * y
  m.b = a * y + b * x
  m.c = c * x - d * y
  m.d = c * y + d * x
}

function scale(length: number, distance: number, ik: IK) {
  if (length && (distance > length ? ik.stretch : ik.compress)) {
    return 1 + (distance / length - 1) * ik.mix
  }
  return 1
}

function aimWorld(joint: Joint, target: Matrix, ik: IK, scratch: Matrix) {
  const { bone, pose } = joint
  const m = bone.world
  const x = target.x - m.x
  const y = target.y - m.y
  if (x || y) {
    rotate(m, wrap(Math.atan2(y, x) - Math.atan2(m.b, m.a)) * ik.mix)
  }
  const factor = scale(Math.hypot(m.a, m.b) * bone.length, Math.hypot(x, y), ik)
  m.a *= factor
  m.b *= factor
  if (ik.uniform) {
    m.c *= factor
    m.d *= factor
  }
  recover(bone, pose, scratch)
}

function aim(joint: Joint, target: Matrix, ik: IK, scratch: Matrix) {
  const { bone, pose } = joint
  const m = basis(bone, pose, scratch)
  const det = determinant(m)
  if (ik.dragon || !det || bone.inherit === 'noScale' || bone.inherit === 'noScaleOrReflection') {
    aimWorld(joint, target, ik, scratch)
    return
  }
  const dx = target.x - bone.world.x
  const dy = target.y - bone.world.y
  const x = (m.d * dx - m.c * dy) / det
  const y = (m.a * dy - m.b * dx) / det
  if (x || y) {
    const current = (pose.rotation + pose.shearX) * rad + (pose.scaleX < 0 ? Math.PI : 0)
    pose.rotation += wrap(Math.atan2(y, x) - current) * ik.mix / rad
  }
  const factor = scale(Math.abs(pose.scaleX) * bone.length, Math.hypot(x, y), ik)
  pose.scaleX *= factor
  if (ik.uniform) {
    pose.scaleY *= factor
  }
  compose(bone, pose)
}

// DragonBones 保持两段的世界长度，先确定肘部，再从移动后的肘部指向目标。
function solveWorld(root: Joint, tip: Joint, target: Matrix, ik: IK, scratch: Matrix) {
  const upper = root.bone.world
  const lower = tip.bone.world
  const dx = target.x - upper.x
  const dy = target.y - upper.y
  const x = lower.x - upper.x
  const y = lower.y - upper.y
  const distance = Math.hypot(dx, dy)
  const first = Math.hypot(x, y)
  const second = Math.hypot(lower.a, lower.b) * tip.bone.length
  if (first) {
    const reflected = root.bone.parent && determinant(root.bone.parent.world) < 0
    const angle = distance ? acos((first * first + distance * distance - second * second) / (2 * first * distance)) : 0
    const direction = distance ? Math.atan2(dy, dx) : Math.atan2(y, x)
    const turn = wrap(direction - Math.atan2(y, x) - (reflected ? -ik.bend : ik.bend) * angle) * ik.mix
    rotate(upper, turn)
    recover(root.bone, root.pose, scratch)
    lower.x = upper.x + x * Math.cos(turn) - y * Math.sin(turn)
    lower.y = upper.y + x * Math.sin(turn) + y * Math.cos(turn)
  }
  aimWorld(tip, target, ik, scratch)
}

// 非均匀缩放下末端轨迹是椭圆。沿指定弯曲侧找距离交点，越界时选最近的极值。
function ellipseAngle(a: number, b: number, c: number, d: number, x: number, y: number, start: number, bend: number, distance: number) {
  function error(t: number) {
    const u = Math.cos(t)
    const v = Math.sin(t)
    return (x + a * u + c * v) ** 2 + (y + b * u + d * v) ** 2 - distance ** 2
  }
  let best = start
  let previous = start
  let left = error(start)
  let minimum = Math.abs(left)
  const step = bend * Math.PI / 16
  for (let i = 1; i <= 16; i++) {
    let end = start + step * i
    const right = error(end)
    if (left * right <= 0) {
      for (let j = 0; j < 30; j++) {
        const mid = (previous + end) / 2
        if (error(mid) * left > 0) {
          previous = mid
        }
        else {
          end = mid
        }
      }
      return (previous + end) / 2
    }
    if (Math.abs(right) < minimum) {
      minimum = Math.abs(right)
      best = end
    }
    previous = end
    left = right
  }
  let low = Math.max(0, (best - start) * bend - Math.PI / 16)
  let high = Math.min(Math.PI, (best - start) * bend + Math.PI / 16)
  for (let i = 0; i < 36; i++) {
    const l = (2 * low + high) / 3
    const r = (low + 2 * high) / 3
    if (Math.abs(error(start + bend * l)) < Math.abs(error(start + bend * r))) {
      high = r
    }
    else {
      low = l
    }
  }
  return start + bend * (low + high) / 2
}

/** Spine 在上臂父级的坐标系内解三角形，以免祖先的镜像或拉伸改变关节角。 */
export function solveIK(root: Joint | undefined, tip: Joint, target: Matrix, ik: IK, scratch: Matrix) {
  if (!root) {
    aim(tip, target, ik, scratch)
    return
  }
  const upper = root.pose
  const lower = tip.pose
  const m = basis(root.bone, upper, scratch)
  const det = determinant(m)
  if (ik.dragon || !det || tip.bone.inherit !== 'normal' || root.bone.inherit === 'noScale' || root.bone.inherit === 'noScaleOrReflection') {
    solveWorld(root, tip, target, ik, scratch)
    return
  }
  const dx = target.x - root.bone.world.x
  const dy = target.y - root.bone.world.y
  const tx = (m.d * dx - m.c * dy) / det
  const ty = (m.a * dy - m.b * dx) / det
  let distance = Math.hypot(tx, ty)
  const rx = (upper.rotation + upper.shearX) * rad
  const ry = (upper.rotation + upper.shearY) * rad
  const a = upper.scaleX * Math.cos(rx)
  const b = upper.scaleX * Math.sin(rx)
  const c = -upper.scaleY * Math.sin(ry)
  const d = upper.scaleY * Math.cos(ry)
  const x = a * lower.x + c * lower.y
  const y = b * lower.x + d * lower.y
  const first = Math.hypot(x, y)
  const length = tip.bone.length * Math.abs(lower.scaleX)
  const second = length * Math.abs(upper.scaleX)
  if (!first) {
    aim(tip, target, ik, scratch)
    return
  }
  const start = Math.atan2(lower.y, lower.x)
  const bend = a * d < b * c ? -ik.bend : ik.bend
  const uniform = Math.abs(Math.abs(upper.scaleX) - Math.abs(upper.scaleY)) < 1e-7 && rx === ry
  const soft = ik.softness * Math.abs(upper.scaleX) * (Math.abs(lower.scaleX) + 1) / 2
  const excess = distance - first - second + soft
  if (soft > 0 && excess > 0) {
    distance -= excess - soft * (1 - Math.max(0, 1 - excess / (2 * soft)) ** 2)
  }
  let angle = start
  if (uniform && second) {
    angle += bend * acos((distance * distance - first * first - second * second) / (2 * first * second))
    if (ik.stretch && distance > first + second) {
      const factor = 1 + (distance / (first + second) - 1) * ik.mix
      upper.scaleX *= factor
      if (ik.uniform) {
        upper.scaleY *= factor
      }
    }
  }
  else if (length) {
    angle = ellipseAngle(a * length, b * length, c * length, d * length, x, y, start, bend, distance)
  }
  const u = Math.cos(angle) * length
  const v = Math.sin(angle) * length
  const direction = Math.atan2(y + b * u + d * v, x + a * u + c * v)
  if (distance) {
    upper.rotation += wrap(Math.atan2(ty, tx) - direction) * ik.mix / rad
  }
  const current = (lower.rotation + lower.shearX) * rad + (lower.scaleX < 0 ? Math.PI : 0)
  lower.rotation += wrap(angle - current) * ik.mix / rad
  compose(root.bone, upper)
  compose(tip.bone, lower)
}
