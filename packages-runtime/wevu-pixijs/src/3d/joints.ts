import type { Coupling3D } from './rigidWorld'
import type { JointHooks, RotatingWorldOptions3D } from './rotatingWorld'
import type { Rotating, RotatingBody3D, XYZ } from './rotationTypes'
import { tensor, updateVelocity } from './angular'
import { add, cross, dot, set } from './rigidMath'
import { vector } from './rigidWorld'
import { rotatingWorld } from './rotatingWorld'

type Vec = Readonly<XYZ>

/** 锚点和铰链轴均为各自局部坐标。默认不求解相连两体之间的碰撞。 */
export type JointOptions3D = {
  anchorA?: Vec
  anchorB?: Vec
  collideConnected?: boolean
} & (
  | { type: 'hinge', axisA?: Vec, axisB?: Vec }
  | { type: 'distance' | 'rope', length: number }
  | { type: 'spring', length: number, stiffness: number, damping: number }
)

export interface Joint3D {
  readonly a: RotatingBody3D
  readonly b: RotatingBody3D
  readonly type: JointOptions3D['type']
}

interface Joint extends Joint3D {
  a: Rotating
  b: Rotating
  anchorA: XYZ
  anchorB: XYZ
  axisA: XYZ
  axisB: XYZ
  length: number
  stiffness: number
  damping: number
  filter: boolean
}

const axes: XYZ[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]

function zero(): XYZ {
  return [0, 0, 0]
}

function unit(v: XYZ) {
  const length = Math.hypot(v[0], v[1], v[2])
  if (!length || !Number.isFinite(length)) {
    throw new RangeError('Expected a finite nonzero hinge axis')
  }
  set(v, v[0] / length, v[1] / length, v[2] / length)
  return v
}

function rotate(out: XYZ, body: Rotating, local: XYZ) {
  const [x, y, z] = body.axes
  set(out, 0, 0, 0)
  add(out, x, local[0])
  add(out, y, local[1])
  add(out, z, local[2])
}

function nonnegative(value: number) {
  if (!(value >= 0 && Number.isFinite(value))) {
    throw new RangeError('Expected a finite nonnegative joint parameter')
  }
  return value
}

export function jointWorld(options: RotatingWorldOptions3D, coupling?: Coupling3D) {
  const joints: Joint[] = []
  const filters = new Map<Rotating, Map<Rotating, number>>()
  const hooks: JointHooks = {
    coupling,
    disabled: (a, b) => !!(filters.get(a)?.has(b) || filters.get(b)?.has(a)),
  }
  const state = rotatingWorld({ ...options, iterations: options.iterations ?? (options.sleep ? 16 : 10) }, hooks)
  const { api, member, solver, connect } = state
  const ra = zero()
  const rb = zero()
  const delta = zero()
  const ta = zero()
  const tb = zero()
  const ia = zero()
  const ib = zero()
  const axis = zero()
  const other = zero()
  const tangent = zero()
  const bitangent = zero()
  const error = zero()

  function filter(a: Rotating, b: Rotating, change: number) {
    let row = filters.get(a)
    if (!row) {
      row = new Map()
      filters.set(a, row)
    }
    const count = (row.get(b) ?? 0) + change
    if (count) {
      row.set(b, count)
    }
    else {
      row.delete(b)
      if (!row.size) {
        filters.delete(a)
      }
    }
  }

  hooks.moved = (body) => {
    for (const j of joints) {
      if (j.a === body && j.b.inverse) {
        api.wake(j.b)
      }
      if (j.b === body && j.a.inverse) {
        api.wake(j.a)
      }
    }
  }

  function anchors(j: Joint) {
    rotate(ra, j.a, j.anchorA)
    rotate(rb, j.b, j.anchorB)
    for (let k = 0; k < 3; k++) {
      delta[k] = (j.b.position[k]! - j.a.position[k]!) + (rb[k]! - ra[k]!)
    }
  }

  // 对标量约束使用 J M⁻¹ Jᵀ。位置修正不写入线速度或角动量。
  function row(j: Joint, n: XYZ, gap: number, angular: boolean, dt: number) {
    const { a, b } = j
    if (angular) {
      set(ta, n[0], n[1], n[2])
      set(tb, n[0], n[1], n[2])
    }
    else {
      cross(ta, ra, n)
      cross(tb, rb, n)
    }
    tensor(a.axes, a.inverseInertia, ta, ia)
    tensor(b.axes, b.inverseInertia, tb, ib)
    const inverse = (angular ? 0 : a.inverse + b.inverse) + dot(ta, ia) + dot(tb, ib)
    const speed = dot(tb, b.angularVelocity) - dot(ta, a.angularVelocity) + (angular ? 0 : dot(n, b.velocity) - dot(n, a.velocity))
    if (gap === 0 && speed === 0) {
      return false
    }
    let push = speed / inverse
    let correction = gap / inverse
    if (j.type === 'spring') {
      // 使用预测位置隐式求解弹簧和阻尼，一个子步仅施加一次。
      const k = dt * j.stiffness
      push = (k * gap + dt * j.damping * speed) / (1 + dt * (k + j.damping) * inverse)
      correction = 0
    }
    else if (j.type === 'rope' && j.length > 0) {
      push = Math.max(0, push)
      correction = Math.max(0, correction)
    }
    if (!angular) {
      add(a.velocity, n, push * a.inverse)
      add(b.velocity, n, -push * b.inverse)
      add(a.position, n, correction * a.inverse)
      add(b.position, n, -correction * b.inverse)
    }
    if (a.inverse && dot(ta, ta)) {
      add(a.angularMomentum, ta, push)
      updateVelocity(a)
      solver.correct(a, ia, correction)
    }
    if (b.inverse && dot(tb, tb)) {
      add(b.angularMomentum, tb, -push)
      updateVelocity(b)
      solver.correct(b, ib, -correction)
    }
    return !!(push || correction)
  }

  function hinge(j: Joint, dt: number) {
    rotate(axis, j.a, j.axisA)
    rotate(other, j.b, j.axisB)
    // 铰链约束一条轴线而不是有向箭头，反向平行同样有效。
    cross(error, axis, other)
    const sine = Math.hypot(...error)
    const cosine = dot(axis, other)
    if (sine) {
      const factor = Math.atan2(sine, Math.abs(cosine)) / sine * (cosine < 0 ? -1 : 1)
      set(error, error[0] * factor, error[1] * factor, error[2] * factor)
    }
    cross(tangent, axis, axes[Math.abs(axis[0]) < 0.8 ? 0 : 1]!)
    unit(tangent)
    cross(bitangent, axis, tangent)
    row(j, tangent, dot(error, tangent), true, dt)
    row(j, bitangent, dot(error, bitangent), true, dt)
  }

  hooks.solve = (dt, pass) => {
    let active = !!coupling && coupling.solve(pass)
    for (let i = 0; i < joints.length; i++) {
      const j = joints[i]!
      const { a, b, type, length } = j
      if ((!a.inverse || a.sleeping) && (!b.inverse || b.sleeping)) {
        continue
      }
      if (type === 'spring' && (pass || (!j.stiffness && !j.damping))) {
        continue
      }
      anchors(j)
      const distance = type === 'hinge' ? 0 : Math.hypot(...delta)
      if (type === 'rope' && distance < length) {
        continue
      }
      connect(a, b)
      if (type === 'hinge' || !length) {
        // 零自然长度弹簧在原点没有唯一径向，沿三轴分解，避免漏掉横向阻尼。
        active = true
        for (let k = 0; k < 3; k++) {
          if (k) {
            anchors(j)
          }
          row(j, axes[k]!, delta[k]!, false, dt)
        }
        if (type === 'hinge') {
          hinge(j, dt)
        }
      }
      else {
        if (distance) {
          set(delta, delta[0] / distance, delta[1] / distance, delta[2] / distance)
        }
        active = row(j, distance ? delta : axes[0]!, distance - length, false, dt) || active
      }
    }
    return active
  }

  function notify(j: Joint) {
    if (j.a.inverse) {
      api.wake(j.a)
    }
    if (j.b.inverse) {
      api.wake(j.b)
    }
  }
  function detach(i: number) {
    const j = joints[i]!
    if (j.filter) {
      filter(j.a, j.b, -1)
    }
    joints.splice(i, 1)
    notify(j)
  }
  const world = {
    ...api,
    get size() { return api.size },
    get jointCount() { return joints.length },
    addJoint(first: RotatingBody3D, second: RotatingBody3D, input: JointOptions3D): Joint3D {
      const a = member(first)
      const b = member(second)
      if (a === b || (!a.inverse && !b.inverse)) {
        throw new RangeError('Joint requires distinct bodies and a dynamic endpoint')
      }
      if (input.type !== 'hinge' && input.type !== 'spring' && input.type !== 'distance' && input.type !== 'rope') {
        throw new RangeError('Unknown 3D joint type')
      }
      const j: Joint = {
        a,
        b,
        type: input.type,
        anchorA: vector(input.anchorA ?? zero()),
        anchorB: vector(input.anchorB ?? zero()),
        axisA: input.type === 'hinge' ? unit(vector(input.axisA ?? axes[2]!)) : axes[2]!,
        axisB: input.type === 'hinge' ? unit(vector(input.axisB ?? axes[2]!)) : axes[2]!,
        length: input.type === 'hinge' ? 0 : nonnegative(input.length),
        stiffness: input.type === 'spring' ? nonnegative(input.stiffness) : 0,
        damping: input.type === 'spring' ? nonnegative(input.damping) : 0,
        filter: !input.collideConnected,
      }
      joints.push(j)
      if (j.filter) {
        filter(a, b, 1)
      }
      notify(j)
      return j
    },
    removeJoint(joint: Joint3D) {
      const i = joints.indexOf(joint as Joint)
      if (i < 0) {
        return false
      }
      detach(i)
      return true
    },
    remove(body: RotatingBody3D) {
      for (let i = joints.length - 1; i >= 0; i--) {
        const j = joints[i]!
        if (j.a === body || j.b === body) {
          detach(i)
        }
      }
      return api.remove(body)
    },
    clear() {
      joints.length = 0
      filters.clear()
      api.clear()
    },
  }
  return { world, state }
}

/** 关节世界复用旋转刚体的碰撞、固定步长和休眠组。 */
export function createJointWorld3D(options: RotatingWorldOptions3D = {}) {
  return jointWorld(options).world
}
