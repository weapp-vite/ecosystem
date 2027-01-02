import type { XYZ } from '../3d/rotationTypes'
import type { ConvexBody3D, Vector } from '../studio/dynamics/geometry'
import type { SpatialState } from './spatialBody'
import { add, cross, difference, dot, set } from '../3d/rigidMath'
import { createTriangleProxy } from '../studio/surfaces/mesh'
import { penetration3D } from '../studio/surfaces/penetration'
import { syncVelocity, tensor, translateBody, xyz } from './spatialBody'

export interface Touch3D {
  normal: XYZ
  depth: number
  point: XYZ
  triangle?: number
}
export interface SoftPatch {
  inverse: number
  velocity: XYZ
  friction: number
  restitution: number
  apply: (axis: Vector, amount: number) => void
  move: (axis: Vector, amount: number) => void
}
/** 将接触点的局部转动速度计入冲量。接触法线从 b 指向 a。 */
export function contactSolver(threshold: number) {
  const ra = xyz()
  const rb = xyz()
  const torque = xyz()
  const d = xyz()
  const relative = xyz()
  function push(b: SpatialState, arm: XYZ, axis: Vector, amount: number) {
    if (!b.inverse) {
      return
    }
    cross(torque, arm, axis)
    add(b.angularMomentum, torque, amount)
    add(b.velocity, axis, b.inverse * amount)
    syncVelocity(b)
  }
  function inverse(b: SpatialState, arm: XYZ, axis: XYZ) {
    if (!b.inverse) {
      return 0
    }
    cross(torque, arm, axis)
    tensor(b.axes, b.inverseInertia, torque, d)
    return b.inverse + dot(torque, d)
  }
  function speed(a: SpatialState | SoftPatch, b: SpatialState) {
    difference(relative, a.velocity, b.velocity)
    if ('axes' in a) {
      cross(d, a.angularVelocity, ra)
      add(relative, d, 1)
    }
    cross(d, b.angularVelocity, rb)
    add(relative, d, -1)
  }
  function solve(a: SpatialState | SoftPatch, b: SpatialState, hit: Touch3D) {
    const sum = a.inverse + b.inverse
    if (!sum) {
      return 0
    }
    const rigid = 'axes' in a
    if (rigid) {
      difference(ra, hit.point, a.position)
    }
    difference(rb, hit.point, b.position)
    speed(a, b)
    const { normal: n, depth } = hit
    const closing = dot(relative, n)
    let result = 0
    if (closing < 0) {
      const m = (rigid ? inverse(a, ra, n) : a.inverse) + inverse(b, rb, n)
      const bounce = -closing > threshold ? Math.min(a.restitution, b.restitution) : 0
      result = (-(1 + bounce) * closing) / m
      if (rigid) {
        push(a, ra, n, result)
      }
      else {
        a.apply(n, result)
      }
      push(b, rb, n, -result)
      if (a.friction && b.friction) {
        speed(a, b)
        add(relative, n, -dot(relative, n))
        const length = Math.sqrt(dot(relative, relative))
        if (length > 1e-10) {
          set(relative, relative[0] / length, relative[1] / length, relative[2] / length)
          const inv = (rigid ? inverse(a, ra, relative) : a.inverse) + inverse(b, rb, relative)
          const drag = Math.min(length / inv, Math.sqrt(a.friction * b.friction) * result)
          if (rigid) {
            push(a, ra, relative, -drag)
          }
          else {
            a.apply(relative, -drag)
          }
          push(b, rb, relative, drag)
        }
      }
    }
    if (depth > 0) {
      if (rigid) {
        translateBody(a, n, (depth * a.inverse) / sum)
      }
      else {
        a.move(n, depth / sum)
      }
      translateBody(b, n, (-depth * b.inverse) / sum)
    }
    return result
  }
  return {
    solve,
    impulse(b: SpatialState, j: Vector, point?: Vector) {
      if (point) {
        difference(rb, point, b.position)
      }
      else {
        rb.fill(0)
      }
      push(b, rb, j, 1)
    },
  }
}

// EPA 会在共面接触时任选一个见证点。沿两侧支撑棱裁到对方的凸体内，
// 取重合接触特征的中心，避免正面撞击在某个角上施加全部冲量。
export function faceCenter(a: ConvexBody3D, b: ConvexBody3D, n: XYZ, depth: number, point: XYZ) {
  const result = xyz()
  const offset = xyz()
  let count = 0
  function visit(source: ConvexBody3D, other: ConvexBody3D, sign: number) {
    let min = Infinity
    for (const v of source.vertices) {
      min = Math.min(min, dot(v, n) * sign)
    }
    difference(offset, source.position, other.position)
    add(offset, n, depth * sign)
    for (const edge of source.edges) {
      if (dot(edge.start, n) * sign > min + 1e-9 || dot(edge.end, n) * sign > min + 1e-9) {
        continue
      }
      let enter = 0
      let leave = edge.length
      for (const axis of other.normals) {
        let lo = Infinity
        let hi = -Infinity
        for (const v of other.vertices) {
          const q = dot(v, axis)
          lo = Math.min(lo, q)
          hi = Math.max(hi, q)
        }
        const origin = dot(edge.start, axis) + dot(offset, axis)
        const dir = dot(edge.direction, axis)
        if (Math.abs(dir) < 1e-12) {
          if (origin < lo - 1e-9 || origin > hi + 1e-9) {
            leave = -1
            break
          }
        }
        else {
          const x = (lo - origin) / dir
          const y = (hi - origin) / dir
          enter = Math.max(enter, Math.min(x, y))
          leave = Math.min(leave, Math.max(x, y))
        }
        if (leave < enter) {
          break
        }
      }
      if (leave - enter <= 1e-10) {
        continue
      }
      add(result, source.position, 1)
      add(result, edge.start, 1)
      add(result, edge.direction, (enter + leave) * 0.5)
      add(result, n, depth * sign * 0.5)
      count++
    }
  }
  visit(a, b, 1)
  visit(b, a, -1)
  if (count) {
    set(point, result[0] / count, result[1] / count, result[2] / count)
  }
}

export function contact(body: ConvexBody3D, b: SpatialState): Touch3D | null {
  if (b.mesh) {
    return b.mesh.collide(body, b.position, b.axes)
  }
  const hit = penetration3D(body, b.shape!)
  if (!hit) {
    return null
  }
  const point = hit.pointA
  add(point, hit.normal, hit.depth / 2)
  if (!body.radius) {
    faceCenter(body, b.shape!, hit.normal, hit.depth, point)
  }
  return { point, normal: hit.normal, depth: hit.depth }
}

// 遍历较小网格的面，对方仍按本地 BVH 筛选候选。
export function meshPairQuery() {
  // 零厚度网格恰好共面时，SAT 两个方向的分离距离均为零。
  // 把同一接触点变换回步前姿态，按接近侧选方向，后续求解轮不能根据反弹速度翻转法线。
  const arm = xyz()
  function priorProjection(b: SpatialState, hit: Touch3D) {
    const prior = b.previousPose!
    difference(arm, hit.point, b.position)
    let projection = dot(hit.normal, prior.center)
    for (let i = 0; i < 3; i++) {
      projection += dot(arm, b.axes[i]!) * dot(hit.normal, prior.frame[i]!)
    }
    return projection
  }
  const proxy = createTriangleProxy()
  const ab = xyz()
  const ac = xyz()
  const normal = xyz()
  return (a: SpatialState, b: SpatialState) => {
    let best: Touch3D | null = null
    for (let i = 0; i < a.indices.length; i += 3) {
      const p = a.vertices[a.indices[i]!]!
      const q = a.vertices[a.indices[i + 1]!]!
      const r = a.vertices[a.indices[i + 2]!]!
      difference(ab, q, p)
      difference(ac, r, p)
      cross(normal, ab, ac)
      const len = Math.sqrt(dot(normal, normal))
      if (!len) {
        continue
      }
      set(normal, normal[0] / len, normal[1] / len, normal[2] / len)
      const hit = contact(proxy({ a: p, b: q, c: r, normal }, true), b)
      if (hit && (!best || hit.depth > best.depth)) {
        best = hit
      }
    }
    if (best && best.depth <= 1e-10 && priorProjection(a, best) < priorProjection(b, best)) {
      const n = best.normal
      set(n, -n[0], -n[1], -n[2])
    }
    return best
  }
}
