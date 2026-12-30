import type { Contact, Rotating, XYZ } from './rotationTypes'
import { add, cross, difference, dot, set } from './rigidMath'

type Vector = Readonly<XYZ>

function normalize(v: XYZ) {
  const length = Math.sqrt(dot(v, v))
  if (length) {
    set(v, v[0] / length, v[1] / length, v[2] / length)
  }
  return length
}

/** 将局部主惯量或其倒数按 R D Rᵀ 作用于世界向量。 */
export function tensor(axes: Rotating['axes'], diagonal: XYZ, v: XYZ, out: XYZ) {
  const [x, y, z] = axes
  const u = dot(x, v) * diagonal[0]
  const w = dot(y, v) * diagonal[1]
  const t = dot(z, v) * diagonal[2]
  set(out, x[0] * u, x[1] * u, x[2] * u)
  add(out, y, w)
  add(out, z, t)
}

function spin(b: Rotating) {
  tensor(b.axes, b.inertia, b.angularVelocity, b.angularMomentum)
}

export function updateVelocity(b: Rotating) {
  tensor(b.axes, b.inverseInertia, b.angularMomentum, b.angularVelocity)
}

function bounds(b: Rotating) {
  if (b.radius) {
    b.extent.fill(b.radius)
    return
  }
  const [x, y, z] = b.axes
  const [u, v, w] = b.halfSize
  for (let i = 0; i < 3; i++) {
    b.extent[i] = Math.abs(x[i]!) * u + Math.abs(y[i]!) * v + Math.abs(z[i]!) * w
  }
}

function orient(b: Rotating) {
  const [rx, ry, rz] = b.rotation
  const cx = Math.cos(rx)
  const cy = Math.cos(ry)
  const cz = Math.cos(rz)
  const sx = Math.sin(rx)
  const sy = Math.sin(ry)
  const sz = Math.sin(rz)
  const [x, y, z] = b.axes
  set(x, cz * cy, sz * cy, -sy)
  set(y, cz * sy * sx - sz * cx, sz * sy * sx + cz * cx, cy * sx)
  cross(z, x, y)
  bounds(b)
  spin(b)
}

/** 每个世界复用自己的积分和接触临时向量。 */
export function createAngularSolver(threshold: number) {
  const mid: Rotating['axes'] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  const axis: XYZ = [0, 0, 0]
  const temp: XYZ = [0, 0, 0]
  const ra: XYZ = [0, 0, 0]
  const rb: XYZ = [0, 0, 0]
  const relative: XYZ = [0, 0, 0]

  function rotate(from: Rotating['axes'], out: Rotating['axes'], dt: number) {
    const angle = normalize(axis) * dt
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    for (let i = 0; i < 2; i++) {
      const v = from[i]!
      const result = out[i]!
      const projection = dot(axis, v) * (1 - c)
      cross(temp, axis, v)
      set(result, v[0] * c, v[1] * c, v[2] * c)
      add(result, temp, s)
      add(result, axis, projection)
    }
    const [x, y, z] = out
    normalize(x)
    cross(z, x, y)
    normalize(z)
    cross(y, z, x)
  }

  function turn(b: Rotating, dt: number) {
    const [x, y, z] = b.axes
    rotate(b.axes, b.axes, dt)
    updateVelocity(b)
    bounds(b)
    const cy = Math.hypot(x[0], x[1])
    b.rotation[0] = cy > 1e-12 ? Math.atan2(y[2], z[2]) : 0
    b.rotation[1] = Math.atan2(-x[2], cy)
    b.rotation[2] = cy > 1e-12 ? Math.atan2(x[1], x[0]) : Math.atan2(-y[0], y[1])
  }

  function integrate(b: Rotating, dt: number) {
    if (!b.inverse || !dt || !dot(b.angularVelocity, b.angularVelocity)) {
      return
    }
    // 非球对称惯量下，以半步姿态估算角速度，世界角动量始终不变。
    const [u, v, w] = b.inverseInertia
    const omega = b.angularVelocity
    set(axis, omega[0], omega[1], omega[2])
    if (u !== v || v !== w) {
      rotate(b.axes, mid, dt / 2)
      tensor(mid, b.inverseInertia, b.angularMomentum, axis)
    }
    turn(b, dt)
  }

  function apply(b: Rotating, direction: Vector, magnitude: number, arm?: XYZ) {
    if (!b.inverse) {
      return
    }
    if (arm) {
      cross(temp, arm, direction)
      add(b.angularMomentum, temp, magnitude)
    }
    add(b.velocity, direction, magnitude * b.inverse)
    if (arm) {
      updateVelocity(b)
    }
  }

  function impulse(b: Rotating, vector: Vector, point?: Vector) {
    if (point) {
      difference(ra, point, b.position)
    }
    apply(b, vector, 1, point ? ra : undefined)
  }

  function pointSpeed(a: Rotating, b: Rotating) {
    difference(relative, a.velocity, b.velocity)
    cross(temp, a.angularVelocity, ra)
    add(relative, temp, 1)
    cross(temp, b.angularVelocity, rb)
    add(relative, temp, -1)
  }

  function inverseMass(b: Rotating, arm: XYZ, direction: XYZ) {
    if (!b.inverse) {
      return 0
    }
    cross(temp, arm, direction)
    tensor(b.axes, b.inverseInertia, temp, axis)
    return b.inverse + dot(temp, axis)
  }

  function solvePoint(a: Rotating, b: Rotating, normal: XYZ, point: XYZ, bounce: number) {
    difference(ra, point, a.position)
    difference(rb, point, b.position)
    pointSpeed(a, b)
    const speed = dot(relative, normal)
    if (speed < 0) {
      const mass = inverseMass(a, ra, normal) + inverseMass(b, rb, normal)
      const j = -(1 + (-speed > threshold ? bounce : 0)) * speed / mass
      apply(a, normal, j, ra)
      apply(b, normal, -j, rb)
      if (a.friction && b.friction) {
        // 偏心法向冲量也会改变接触点的切向速度。
        pointSpeed(a, b)
        add(relative, normal, -dot(relative, normal))
        const slip = normalize(relative)
        if (slip > 1e-12) {
          const tangentMass = inverseMass(a, ra, relative) + inverseMass(b, rb, relative)
          const drag = Math.min(slip / tangentMass, j * Math.sqrt(a.friction * b.friction))
          apply(a, relative, -drag, ra)
          apply(b, relative, drag, rb)
        }
      }
    }
    return speed < 0
  }

  function solve(a: Rotating, b: Rotating, contact: Contact, depth: number) {
    const { normal, point, points, count } = contact
    // 质心先解整体反弹，边缘点只抵消剩余闭合速度，避免同一碰撞多次注入恢复能量。
    let changed = solvePoint(a, b, normal, point, Math.min(a.restitution, b.restitution))
    if (count > 1 && (dot(a.angularVelocity, a.angularVelocity) || dot(b.angularVelocity, b.angularVelocity))) {
      for (let i = 0; i < count; i++) {
        changed = solvePoint(a, b, normal, points[i]!, 0) || changed
      }
    }
    if (depth > 0) {
      const sum = a.inverse + b.inverse
      add(a.position, normal, depth * (a.inverse / sum))
      add(b.position, normal, -depth * (b.inverse / sum))
    }
    return depth > 0 || changed
  }

  function correct(b: Rotating, direction: XYZ, magnitude: number) {
    const length = Math.sqrt(dot(direction, direction))
    if (length && magnitude) {
      set(axis, direction[0], direction[1], direction[2])
      turn(b, Math.max(-0.35, Math.min(0.35, length * magnitude)) / length)
    }
  }
  return { orient, spin, integrate, impulse, solve, correct }
}
