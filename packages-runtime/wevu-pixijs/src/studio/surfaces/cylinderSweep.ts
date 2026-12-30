import type { XYZ } from '../../3d/rotationTypes'
import type { Vector } from '../dynamics/geometry'
import type { ConvexMotion3D, Spin } from '../dynamics/motion'
import type { ConvexHit3D } from '../dynamics/sweep'
import type { Cylinder3D } from './cylinder'
import type { Body, SupportShape } from './penetrationSimplex'
import { add, cross, difference, dot, set } from '../../3d/rigidMath'
import { tolerance } from '../dynamics/axes'
import { checkVector } from '../dynamics/geometry'
import { createSpin, spinning } from '../dynamics/motion'
import { collideCylinder3D } from './cylinder'
import { createSimplex, unit, vector } from './penetrationSimplex'

const zero: Vector = [0, 0, 0]
type Turn = Spin<SupportShape>

export function cylinderSpin(body: Cylinder3D, rotation: ConvexMotion3D['rotation']) {
  const spin = createSpin(body.position, rotation, (track, arm, axis) => {
    const d = vector()
    cross(d, axis, arm)
    const orbit = Math.hypot(...d)
    cross(d, axis, body.axis)
    const tilt = Math.hypot(...d)
    // 圆柱自转不改变其占据的空间。轴向平行时只需跟踪中心公转。
    const reach = tilt ? orbit + body.halfLength * tilt + body.radius : orbit
    return { shape: { axis: track(body.axis), halfLength: body.halfLength, radius: body.radius }, reach }
  })
  return spin?.reach === 0 ? undefined : spin
}

/** 有限圆柱沿任意非单位方向的支撑高度，平盖和棱边均不作球形膨胀。 */
export function cylinderSpan(shape: Pick<Cylinder3D, 'axis' | 'halfLength' | 'radius'>, n: Vector) {
  const u = shape.axis
  const radial = Math.hypot(u[1] * n[2] - u[2] * n[1], u[2] * n[0] - u[0] * n[2], u[0] * n[1] - u[1] * n[0])
  return shape.halfLength * Math.abs(dot(n, u)) + shape.radius * radial
}

// 无用户回调，单纯形只在一次查询内有效；命中法线由调用方独占。
const simplex = /* @__PURE__ */ createSimplex()
const direction = /* @__PURE__ */ vector()
const tangent = /* @__PURE__ */ vector()
const plane = /* @__PURE__ */ vector()

type CylinderShape = Pick<Cylinder3D, 'axis' | 'radius' | 'halfLength'>
const closest = /* @__PURE__ */ vector()
const start = /* @__PURE__ */ vector()
const segment = /* @__PURE__ */ vector()

// 平行圆柱的差集仍是圆柱。轴向与径向分别给出精确间隙，端盖共面时
// 不让三维单纯形在一圈等高支撑点之间反复切换。
function parallelGap(a: CylinderShape, b: CylinderShape, n: XYZ) {
  cross(tangent, a.axis, b.axis)
  if (Math.hypot(...tangent) * (b.halfLength + b.radius) > tolerance * 0.01) {
    return
  }
  const { offset } = simplex
  const y = dot(offset, a.axis)
  const axial = Math.abs(y) - (a.halfLength + b.halfLength)
  cross(tangent, offset, a.axis)
  cross(tangent, tangent, a.axis)
  const radial = unit(tangent) - (a.radius + b.radius)
  // 棱边两种法线均有效，沿最后一条分离轴选面，再按最终姿态求精确方向。
  if (axial > radial + tolerance || (axial >= radial - tolerance && Math.abs(dot(n, a.axis)) > Math.SQRT1_2)) {
    const sign = y < 0 ? 1 : -1
    set(n, sign * a.axis[0], sign * a.axis[1], sign * a.axis[2])
  }
  else {
    set(n, ...tangent)
  }
  const gap = -dot(offset, n) - cylinderSpan(a, n) - cylinderSpan(b, n)
  return gap > tolerance ? gap : 0
}

// 多面体仅在端盖平面上有可能接触时，截面是点、棱或凸多边形。
// 找到轴心到截面边界的最近点，再验证面内投影，兼容轴心落在多边形内。
function capGap(a: CylinderShape, b: Exclude<SupportShape, CylinderShape>, n: XYZ) {
  const { axis } = a
  const { offset } = simplex
  const y = dot(offset, axis)
  let lo = Infinity
  let hi = -Infinity
  for (const p of b.vertices) {
    const u = dot(p, axis) + y
    lo = Math.min(lo, u)
    hi = Math.max(hi, u)
  }
  const sign = lo > -hi ? 1 : -1
  const side = Math.max(lo, -hi)
  if (Math.abs(side - a.halfLength) > tolerance) {
    return
  }
  let distance = Infinity
  for (const edge of b.edges) {
    const from = sign * (y + dot(edge.start, axis)) <= side + tolerance
    const to = sign * (y + dot(edge.end, axis)) <= side + tolerance
    if (!from && !to) {
      continue
    }
    set(start, ...offset)
    add(start, from ? edge.start : edge.end, 1)
    add(start, axis, -dot(start, axis))
    if (from && to) {
      difference(segment, edge.end, edge.start)
      add(segment, axis, -dot(segment, axis))
      const length2 = dot(segment, segment)
      if (length2) {
        add(start, segment, Math.max(0, Math.min(1, -dot(start, segment) / length2)))
      }
    }
    const d = dot(start, start)
    if (d < distance) {
      distance = d
      set(closest, ...start)
    }
  }
  if (!Number.isFinite(distance)) {
    return
  }
  if (unit(closest) <= a.radius + tolerance) {
    return 0
  }
  // 不在端盖上的顶点可能伸到分离线内侧。将法线朝端盖方向倾斜到
  // 足以分开整个凸包，再用真实支撑平面复算安全距离。
  let tilt = 0
  for (const p of b.vertices) {
    const radial = dot(offset, closest) + dot(p, closest) - a.radius
    const away = sign * (y + dot(p, axis)) - side
    if (away <= tolerance) {
      if (radial <= tolerance) {
        return 0
      }
    }
    else if (radial < 0) {
      tilt = Math.max(tilt, (Math.sqrt(distance) - a.radius - radial) / away)
    }
  }
  set(n, -closest[0], -closest[1], -closest[2])
  add(n, axis, -sign * tilt)
  unit(n)
  const gap = -simplex.sample(a, b, n, 0)
  return gap > tolerance ? gap : undefined
}

function separation(a: CylinderShape, b: SupportShape, n: XYZ, margin: number) {
  const { sample, reduce, nearest } = simplex
  let size = 0
  let distance = Infinity
  for (let i = 0; i < 96; i++) {
    const h = sample(a, b, n, size)
    const gap = -h - margin
    // 只能沿支撑平面下界推进，不能把单纯形最近点距离当作安全步长。
    if (gap > tolerance && (gap * 2 >= distance - margin || h + distance <= tolerance)) {
      return gap
    }
    if (h + distance <= tolerance) {
      return 0
    }
    size = reduce(size + 1)
    distance = Math.hypot(...nearest)
    if (size === 4 || distance <= margin + tolerance) {
      return 0
    }
    set(n, -nearest[0] / distance, -nearest[1] / distance, -nearest[2] / distance)
  }
  if (!('axis' in b) && !margin) {
    const gap = capGap(a, b, n)
    if (gap !== undefined) {
      return gap
    }
  }
  throw new RangeError('Cylinder separation did not converge')
}

// n·(p + s·ω×p) = (n + s·n×ω)·p。沿该方向重新取支撑，允许最近点在侧面、
// 平盖及棱边间切换；不能把当前见证点的瞬时速度当作整个物体的速度界。
function projected(shape: SupportShape, n: Vector, spin: Turn | undefined, s: number, sign: number, d: XYZ) {
  set(d, ...n)
  if (spin) {
    add(d, spin.velocity, s)
  }
  if ('axis' in shape) {
    return cylinderSpan(shape, d)
  }
  let extent = -Infinity
  for (const p of shape.vertices) {
    extent = Math.max(extent, sign * dot(p, d))
  }
  return extent
}

// 三角树遍历复用圆柱运动参数，所有候选面均从 t=0 计算。
export function castCylinder(a: Cylinder3D, b: Body, delta: Vector, left?: Spin<CylinderShape>, right?: Turn): ConvexHit3D | null {
  const first = left?.shape ?? a
  const second = right?.shape ?? b
  const margin = 'axis' in b ? 0 : b.radius
  const { offset } = simplex
  const n = direction
  const d = tangent
  difference(n, a.position, b.position)
  if (!unit(n)) {
    n[0] = 1
  }
  const repeats = !delta[0] && !delta[1] && !delta[2] && (!left || !right || left.angle === right.angle)
  const spin = left ?? right
  const end = repeats && spin ? Math.min(1, 2 * Math.PI / spin.angle) : 1
  let time = 0
  for (let i = 0; i < 4096; i++) {
    difference(offset, b.position, a.position)
    add(offset, delta, -time)
    left?.pose(time, offset, -1)
    right?.pose(time, offset, 1)
    checkVector(offset)
    const parallel = 'axis' in second ? parallelGap(first, second, n) : undefined
    const gap = parallel ?? separation(first, second, n, margin)
    if (!gap) {
      if (!time) {
        return collideCylinder3D(a, b) ?? { normal: [...n], time, depth: 0 }
      }
      // 终点单纯形已包含原点，最后一次搜索方向可指向任意特征。
      // 取推进至此的分离平面，避免把平面正碰误判为斜向撞击。
      return { normal: [...(parallel === undefined ? plane : n)], time, depth: 0 }
    }
    set(plane, ...n)
    if (time >= end) {
      return null
    }
    const remaining = end - time
    const closing = -dot(delta, n)
    let step = remaining
    if (!spin) {
      if (closing <= 0 || closing * remaining < gap - tolerance) {
        return null
      }
      step = Math.min(remaining, gap / closing)
    }
    else {
      const acceleration = (left?.projectMotion(n) ?? 0) + (right?.projectMotion(n) ?? 0)
      const speed = closing + (right ? dot(right.center, right.velocity) : 0) - (left ? dot(left.center, left.velocity) : 0)
      const shift = dot(offset, n) + margin
      // 转动的二阶余项按最大径向距离界定。支撑函数与余项之和凸，
      // 因此两端都为负的区间内部也不可能接触。
      let low = 0
      let high = remaining
      for (let j = 0; j < 64; j++) {
        const upper = shift + step * (speed + acceleration * step / 2)
          + projected(first, n, left, step, -1, d) + projected(second, n, right, step, 1, d)
        if (!Number.isFinite(upper)) {
          throw new RangeError('Cylinder sweep lost precision')
        }
        if (upper < 0) {
          low = step
          if (high <= low * 1.001) {
            break
          }
        }
        else {
          high = step
        }
        step = (low + high) / 2
      }
      step = low
    }
    if (!(time + step > time)) {
      throw new RangeError('Cylinder sweep lost precision')
    }
    time = Math.min(end, time + step)
  }
  throw new RangeError('Cylinder sweep did not converge')
}

/** 有限圆柱与圆柱、胶囊或凸包的连续相对平移；返回首次接触，不修改输入。 */
export function sweepCylinder3D(a: Cylinder3D, b: Body, delta: Vector) {
  checkVector(a.position)
  checkVector(b.position)
  checkVector(delta)
  return castCylinder(a, b, delta)
}

/** 两体在一步内均可平移、绕随动支点旋转。时间在 [0,1]，法线从第二体指向圆柱。 */
export function sweepCylinderMotion3D(a: Cylinder3D, b: Body, motionA: ConvexMotion3D, motionB: ConvexMotion3D = {}) {
  checkVector(a.position)
  checkVector(b.position)
  const delta = vector()
  difference(delta, motionA.delta ?? zero, motionB.delta ?? zero)
  checkVector(delta)
  const left = motionA.rotation && cylinderSpin(a, motionA.rotation)
  const right = motionB.rotation && ('axis' in b ? cylinderSpin(b, motionB.rotation) : spinning(b, motionB.rotation))
  return castCylinder(a, b, delta, left, right)
}
