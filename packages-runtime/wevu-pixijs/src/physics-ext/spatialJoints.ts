import type { JointOptions3D } from '../3d/joints'
import type { XYZ } from '../3d/rotationTypes'
import type { SpatialBody3D, SpatialState } from './spatialBody'
import { add, cross, difference, dot, set } from '../3d/rigidMath'
import { rotationAxis } from '../studio/surfaces/planar'
import { axes, copy, syncShape, syncVelocity, tensor, toWorld, translateBody, xyz, zero } from './spatialBody'

/** 断裂阈值须为正有限数；省略时不限制对应冲量。 */
export type SpatialJointOptions = JointOptions3D & {
  breakImpulse?: number
  breakAngularImpulse?: number
}

export interface SpatialJoint {
  readonly a: SpatialBody3D
  readonly b: SpatialBody3D
  readonly type: JointOptions3D['type']
  readonly broken: boolean
  /** 当前子步的合线冲量大小；断裂时保留触发值。 */
  readonly impulse: number
  /** 两端绕各自质心的合角冲量大小取较大者，包含偏心锚点的力矩。 */
  readonly angularImpulse: number
}

export interface SpatialBreak {
  readonly joint: SpatialJoint
  readonly tick: number
  readonly impulse: number
  readonly angularImpulse: number
}

interface Joint extends SpatialJoint {
  a: SpatialState
  b: SpatialState
  broken: boolean
  impulse: number
  angularImpulse: number
  limit: number
  angularLimit: number
  anchorA: XYZ
  anchorB: XYZ
  axisA: XYZ
  axisB: XYZ
  length: number
  stiffness: number
  damping: number
  filter: boolean
  linear: XYZ
  torqueA: XYZ
  torqueB: XYZ
}

const basis = axes()

function unit(v: XYZ) {
  const d = Math.hypot(...v)
  if (!d || !Number.isFinite(d)) {
    throw new RangeError('Expected a finite nonzero hinge axis')
  }
  set(v, v[0] / d, v[1] / d, v[2] / d)
  return v
}

function parameter(value: number) {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError('Expected a finite nonnegative joint parameter')
  }
  return value
}

function threshold(value?: number) {
  if (value === undefined) {
    return Infinity
  }
  if (!parameter(value)) {
    throw new RangeError('Expected a positive joint threshold')
  }
  return value
}

function clearLoad(j: Joint) {
  j.impulse = j.angularImpulse = 0
  j.linear.fill(0)
  j.torqueA.fill(0)
  j.torqueB.fill(0)
}

/** 保存初始约束顺序。断裂或原体碎裂只停用约束，显式移除则不再参与重置。 */
export function createSpatialJoints() {
  const registered = new Set<Joint>()
  const active = new Set<Joint>()
  const filters = new Map<SpatialState, Map<SpatialState, number>>()
  const events: SpatialBreak[] = []
  let tick = 0

  function activate(j: Joint) {
    active.add(j)
    if (j.filter) {
      let row = filters.get(j.a)
      if (!row) {
        row = new Map()
        filters.set(j.a, row)
      }
      row.set(j.b, (row.get(j.b) ?? 0) + 1)
    }
  }

  function deactivate(j: Joint) {
    if (active.delete(j) && j.filter) {
      const row = filters.get(j.a)!
      const count = row.get(j.b)! - 1
      if (count) {
        row.set(j.b, count)
      }
      else {
        row.delete(j.b)
        if (!row.size) {
          filters.delete(j.a)
        }
      }
    }
  }

  const ra = xyz()
  const rb = xyz()
  const delta = xyz()
  const ta = xyz()
  const tb = xyz()
  const ia = xyz()
  const ib = xyz()
  const axis = xyz()
  const other = xyz()
  const tangent = xyz()
  const bitangent = xyz()
  const error = xyz()
  const linear = xyz()
  const torqueA = xyz()
  const torqueB = xyz()
  const shift = xyz()
  const turnA = xyz()
  const turnB = xyz()
  const pair: [number, number] = [0, 0]

  // 在同一世界姿态上逐行求解；临时冲量和位置修正均按 A 正、B 负存储。
  // 各平移行正交，前面行只通过角速度和姿态修正影响本行。
  function row(j: Joint, n: XYZ, gap: number, angular: boolean, dt: number) {
    const { a, b } = j
    if (angular) {
      set(ta, ...n)
      set(tb, ...n)
    }
    else {
      cross(ta, ra, n)
      cross(tb, rb, n)
    }
    tensor(a.axes, a.inverseInertia, ta, ia)
    tensor(b.axes, b.inverseInertia, tb, ib)
    const inverse = (angular ? 0 : a.inverse + b.inverse) + dot(ta, ia) + dot(tb, ib)
    const speed = dot(tb, b.angularVelocity) - dot(ta, a.angularVelocity) - dot(ia, torqueA) - dot(ib, torqueB)
      + (angular ? 0 : dot(n, b.velocity) - dot(n, a.velocity))
    gap -= dot(ta, turnA) + dot(tb, turnB)
    let push = speed / inverse
    let correction = gap / inverse
    if (j.type === 'spring') {
      const k = dt * j.stiffness
      push = (k * gap + dt * j.damping * speed) / (1 + dt * (k + j.damping) * inverse)
      correction = 0
    }
    else if (j.type === 'rope' && j.length) {
      push = Math.max(0, push)
      correction = Math.max(0, correction)
    }
    if (!angular) {
      add(linear, n, push)
      add(shift, n, correction)
    }
    add(torqueA, ta, push)
    add(torqueB, tb, push)
    add(turnA, ia, correction)
    add(turnB, ib, correction)
  }

  function hinge(j: Joint, dt: number) {
    toWorld(axis, j.a.axes, j.axisA)
    toWorld(other, j.b.axes, j.axisB)
    cross(error, axis, other)
    const sine = Math.hypot(...error)
    const cosine = dot(axis, other)
    // 反向平行同样有效，取两条轴线的最小夹角。
    if (sine) {
      const scale = Math.atan2(sine, Math.abs(cosine)) / sine * (cosine < 0 ? -1 : 1)
      set(error, error[0] * scale, error[1] * scale, error[2] * scale)
    }
    cross(tangent, axis, basis[Math.abs(axis[0]) < 0.8 ? 0 : 1])
    unit(tangent)
    cross(bitangent, axis, tangent)
    row(j, tangent, dot(error, tangent), true, dt)
    row(j, bitangent, dot(error, bitangent), true, dt)
  }

  function apply(b: SpatialState, torque: XYZ, turn: XYZ, sign: number) {
    if (!b.inverse) {
      return
    }
    add(b.velocity, linear, sign * b.inverse)
    add(b.angularMomentum, torque, sign)
    const angle = Math.sqrt(dot(turn, turn))
    if (angle) {
      // 仅修正姿态，不向角动量注入位置误差；每轮最多转动 0.35 弧度。
      set(axis, turn[0] / angle, turn[1] / angle, turn[2] / angle)
      rotationAxis(sign * Math.min(0.35, angle), pair)
      const [c, s] = pair
      for (let i = 0; i < 2; i++) {
        const v = b.axes[i]!
        const projection = dot(axis, v) * (1 - c)
        cross(other, axis, v)
        set(v, c * v[0], c * v[1], c * v[2])
        add(v, other, s)
        add(v, axis, projection)
      }
      const [x, y, z] = b.axes
      unit(x)
      cross(z, x, y)
      unit(z)
      cross(y, z, x)
      add(b.position, shift, sign * b.inverse)
      syncShape(b)
    }
    else if (dot(shift, shift)) {
      translateBody(b, shift, sign * b.inverse)
    }
    syncVelocity(b)
  }

  function solve(dt: number, pass: number) {
    for (const j of active) {
      const { a, b, type, length } = j
      if (type === 'spring' && (pass || (!j.stiffness && !j.damping))) {
        continue
      }
      toWorld(ra, a.axes, j.anchorA)
      toWorld(rb, b.axes, j.anchorB)
      difference(delta, b.position, a.position)
      add(delta, rb, 1)
      add(delta, ra, -1)
      const distance = length ? Math.hypot(...delta) : 0
      if (type === 'rope' && distance < length) {
        continue
      }
      linear.fill(0)
      torqueA.fill(0)
      torqueB.fill(0)
      shift.fill(0)
      turnA.fill(0)
      turnB.fill(0)
      if (length) {
        if (distance) {
          set(delta, delta[0] / distance, delta[1] / distance, delta[2] / distance)
        }
        row(j, distance ? delta : basis[0], distance - length, false, dt)
      }
      else {
        for (let k = 0; k < 3; k++) {
          row(j, basis[k]!, delta[k]!, false, dt)
        }
        if (type === 'hinge') {
          hinge(j, dt)
        }
      }
      // 先检查整个约束的合冲量。超载时本轮所有行都不生效，避免先吸收一部分撞击。
      add(j.linear, linear, 1)
      add(j.torqueA, torqueA, 1)
      add(j.torqueB, torqueB, 1)
      j.impulse = Math.hypot(...j.linear)
      j.angularImpulse = Math.max(Math.hypot(...j.torqueA), Math.hypot(...j.torqueB))
      if (j.impulse >= j.limit || j.angularImpulse >= j.angularLimit) {
        j.broken = true
        deactivate(j)
        events.push({ joint: j, tick, impulse: j.impulse, angularImpulse: j.angularImpulse })
        continue
      }
      apply(a, torqueA, turnA, 1)
      apply(b, torqueB, turnB, -1)
    }
  }

  return {
    add(a: SpatialState, b: SpatialState, options: SpatialJointOptions): SpatialJoint {
      if (a === b || (!a.inverse && !b.inverse)) {
        throw new RangeError('Joint requires distinct bodies and a dynamic endpoint')
      }
      const { type } = options
      if (type !== 'hinge' && type !== 'distance' && type !== 'rope' && type !== 'spring') {
        throw new RangeError('Unknown 3D joint type')
      }
      const j: Joint = {
        a,
        b,
        type,
        broken: false,
        impulse: 0,
        angularImpulse: 0,
        limit: threshold(options.breakImpulse),
        angularLimit: threshold(options.breakAngularImpulse),
        anchorA: copy(options.anchorA ?? zero),
        anchorB: copy(options.anchorB ?? zero),
        axisA: type === 'hinge' ? unit(copy(options.axisA ?? basis[2])) : basis[2],
        axisB: type === 'hinge' ? unit(copy(options.axisB ?? basis[2])) : basis[2],
        length: type === 'hinge' ? 0 : parameter(options.length),
        stiffness: type === 'spring' ? parameter(options.stiffness) : 0,
        damping: type === 'spring' ? parameter(options.damping) : 0,
        filter: !options.collideConnected,
        linear: xyz(),
        torqueA: xyz(),
        torqueB: xyz(),
      }
      registered.add(j)
      activate(j)
      return j
    },
    remove(joint: SpatialJoint) {
      const j = joint as Joint
      if (!registered.delete(j)) {
        return false
      }
      deactivate(j)
      return true
    },
    detach(body: SpatialState, permanent: boolean) {
      for (const j of registered) {
        if (j.a === body || j.b === body) {
          deactivate(j)
          if (permanent) {
            registered.delete(j)
          }
        }
      }
    },
    disabled(a: SpatialState, b: SpatialState) {
      return !!(filters.get(a)?.has(b) || filters.get(b)?.has(a))
    },
    begin(step: number) {
      tick = step
      for (const j of active) {
        clearLoad(j)
      }
    },
    solve,
    reset() {
      active.clear()
      filters.clear()
      events.length = 0
      for (const j of registered) {
        if (j.a.parent || j.b.parent) {
          registered.delete(j)
          continue
        }
        j.broken = false
        clearLoad(j)
        activate(j)
      }
    },
    clear() {
      registered.clear()
      active.clear()
      filters.clear()
      events.length = 0
    },
    get size() { return active.size },
    get breaks(): readonly SpatialBreak[] { return events },
    clearEvents() {
      events.length = 0
    },
  }
}
