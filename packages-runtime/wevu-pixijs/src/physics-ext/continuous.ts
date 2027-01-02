import type { XYZ } from '../3d/rotationTypes'
import type { ConvexBody3D, Vector } from '../studio/dynamics/geometry'
import type { ConvexMotion3D } from '../studio/dynamics/motion'
import type { Touch3D } from './response'
import type { SpatialHooks } from './space'
import type { SpatialBody3D, SpatialState } from './spatialBody'
import { add, cross, difference, dot, set } from '../3d/rigidMath'
import { sweepConvexMotion3D } from '../studio/dynamics/motion'
import { createTriangleProxy } from '../studio/surfaces/mesh'
import { createWitness } from './movingMesh'
import { contact, faceCenter } from './response'
import { xyz } from './spatialBody'

export interface ContinuousHit3D {
  readonly tick: number
  /** 在当前固定子步内命中的时间比例。 */
  readonly fraction: number
  readonly a: SpatialBody3D
  readonly b: SpatialBody3D
  readonly point: Vector
  readonly normal: Vector
  readonly impulse: number
  readonly triangle?: number
}
interface Impact {
  a: SpatialState
  b: SpatialState
  faceA: number
  faceB: number
  coincident?: number[]
  time: number
  normal: XYZ
  depth: number
}

function shapeReader() {
  const facet = createTriangleProxy()
  const u = xyz()
  const v = xyz()
  const normal = xyz()
  return (b: SpatialState, i: number) => {
    if (b.shape) {
      return b.shape
    }
    const a = b.vertices[b.indices[i]!]!
    const q = b.vertices[b.indices[i + 1]!]!
    const r = b.vertices[b.indices[i + 2]!]!
    difference(u, q, a)
    difference(v, r, a)
    cross(normal, u, v)
    const len = Math.sqrt(dot(normal, normal))
    if (!len) {
      throw new RangeError('Collapsed mesh triangle')
    }
    set(normal, normal[0] / len, normal[1] / len, normal[2] / len)
    return facet({ a, b: q, c: r, normal }, true)
  }
}
function motion(b: SpatialState, dt: number): ConvexMotion3D {
  const { velocity: v, angularVelocity: w } = b
  const delta: XYZ = [v[0] * dt, v[1] * dt, v[2] * dt]
  const speed = Math.sqrt(dot(w, w))
  return speed ? { delta, rotation: { axis: w, angle: speed * dt, pivot: b.position } } : { delta }
}
// 分离轴给出 TOI 和法线。碰撞刚好发生在棱或顶点时，从最靠近对方的支撑特征求作用点。
function support(shape: ConvexBody3D, n: Vector, sign: number, out: XYZ) {
  let best = -Infinity
  let count = 0
  for (const v of shape.vertices) {
    best = Math.max(best, dot(v, n) * sign)
  }
  out.fill(0)
  for (const v of shape.vertices) {
    if (best - dot(v, n) * sign < 1e-9) {
      count++
      add(out, v, 1)
    }
  }
  set(out, out[0] / count, out[1] / count, out[2] / count)
  add(out, shape.position, 1)
  return count
}
function witness(a: ConvexBody3D, b: ConvexBody3D, hit: Impact): Touch3D {
  const point = xyz()
  const other = xyz()
  const m = support(a, hit.normal, -1, point)
  const n = support(b, hit.normal, 1, other)
  if (n < m) {
    set(point, ...other)
  }
  if (m > 1 && n > 1) {
    faceCenter(a, b, hit.normal, hit.depth, point)
  }
  return { point, normal: hit.normal, depth: hit.depth, triangle: hit.faceB >= 0 ? hit.faceB / 3 : undefined }
}
function closing(a: SpatialState, b: SpatialState, point: Vector, n: Vector) {
  const arm = xyz()
  const spin = xyz()
  const speed = xyz()
  difference(speed, a.velocity, b.velocity)
  difference(arm, point, a.position)
  cross(spin, a.angularVelocity, arm)
  add(speed, spin, 1)
  difference(arm, point, b.position)
  cross(spin, b.angularVelocity, arm)
  add(speed, spin, -1)
  return dot(n, speed) < -1e-9
}

/** 先计算全场最早接触，再一起推进到接触时刻；冲量改变速度后重新搜索余下时间。 */
export function continuousSolver(capacity: number, disabled: SpatialHooks['disabled']) {
  const left = shapeReader()
  const right = shapeReader()
  const gap = xyz()
  const velocity = xyz()
  const events: ContinuousHit3D[] = []
  const enabled = new Set<SpatialState>()
  function active(b: SpatialState) {
    return enabled.has(b.parent ?? b)
  }
  const clip = createWitness()
  const moment = { area: 0, sum: xyz() }
  function meshPatch(u: ConvexBody3D, hit: Impact): Touch3D {
    const { b, normal, depth, faceB, coincident } = hit
    moment.area = 0
    moment.sum.fill(0)
    const { vertices, indices } = b
    function cut(i: number) {
      return clip(
        u,
        normal,
        depth,
        vertices[indices[i]!]!,
        vertices[indices[i + 1]!]!,
        vertices[indices[i + 2]!]!,
        coincident ? moment : undefined,
      )
    }
    const point = cut(faceB)
    if (coincident) {
      for (const face of coincident) {
        cut(face)
      }
      if (moment.area > 1e-18) {
        set(point, ...u.position)
        add(point, moment.sum, 1 / moment.area)
        add(point, normal, depth)
      }
    }
    return { point, normal, depth, triangle: faceB / 3 }
  }
  let limited = 0
  function overlapsPath(a: SpatialState, b: SpatialState, dt: number) {
    difference(gap, a.position, b.position)
    difference(velocity, a.velocity, b.velocity)
    const length2 = dot(velocity, velocity)
    if (length2) {
      add(gap, velocity, Math.max(0, Math.min(dt, -dot(gap, velocity) / length2)))
    }
    return dot(gap, gap) <= (a.radius + b.radius + 1e-9) ** 2
  }
  function search(items: SpatialState[], dt: number) {
    let best: Impact | undefined
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        let a = items[i]!
        let b = items[j]!
        if ((!a.inverse && !b.inverse) || (!active(a) && !active(b)) || disabled(a, b) || !overlapsPath(a, b, dt)) {
          continue
        }
        if (a.mesh && !b.mesh) {
          const tmp = a
          a = b
          b = tmp
        }
        const ma = motion(a, dt)
        const mb = motion(b, dt)
        const na = a.shape ? 1 : a.indices.length
        const nb = b.shape ? 1 : b.indices.length
        for (let ia = 0; ia < na; ia += 3) {
          const u = left(a, ia)
          for (let ib = 0; ib < nb; ib += 3) {
            const v = right(b, ib)
            const hit = sweepConvexMotion3D(u, v, ma, mb)
            if (!hit) {
              continue
            }
            if (
              best
              && a.shape
              && b.mesh
              && best.a === a
              && best.b === b
              && Math.abs(hit.time - best.time) < 1e-12
              && Math.abs(hit.depth - best.depth) < 1e-9
              && dot(hit.normal, best.normal) > 1 - 1e-12
            ) {
              ;(best.coincident ??= []).push(ib)
              continue
            }
            if (best && hit.time >= best.time) {
              continue
            }
            const candidate = { a, b, faceA: a.mesh ? ia : -1, faceB: b.mesh ? ib : -1, ...hit }
            if (
              !hit.time
              && hit.depth <= 1e-9
              && !closing(a, b, (a.shape && b.mesh ? meshPatch(u, candidate) : witness(u, v, candidate)).point, hit.normal)
            ) {
              continue
            }
            best = candidate
          }
        }
      }
    }
    return best
  }
  function advance(
    items: SpatialState[],
    dt: number,
    move: Parameters<SpatialHooks['advance']>[2],
    respond: Parameters<SpatialHooks['advance']>[3],
    tick: number,
  ) {
    if (!enabled.size || !items.some(active)) {
      move(dt)
      return
    }
    let remaining = dt
    for (let n = 0; remaining > 0; n++) {
      const hit = search(items, remaining)
      if (!hit) {
        move(remaining, true)
        return
      }
      if (n === capacity) {
        limited++
        return
      }
      const duration = remaining * hit.time
      if (duration) {
        move(duration, true)
        remaining -= duration
      }
      const { a, b, faceA, faceB } = hit
      const u = left(a, faceA)
      let patch: Touch3D
      if (a.shape && b.mesh) {
        patch = meshPatch(u, hit)
      }
      else {
        const exact = a.shape && contact(a.shape, b)
        patch = exact && dot(exact.normal, hit.normal) > 0.999999 ? exact : witness(u, right(b, faceB), hit)
      }
      const impulse = respond(a, b, patch)
      events.push({
        tick,
        fraction: (dt - remaining) / dt,
        a,
        b,
        point: patch.point,
        normal: patch.normal,
        triangle: patch.triangle,
        impulse,
      })
    }
  }
  return {
    enable: (b: SpatialState) => enabled.add(b),
    remove: (b: SpatialState) => enabled.delete(b),
    clear() {
      enabled.clear()
    },
    advance,
    events: events as readonly ContinuousHit3D[],
    get limited() {
      return limited
    },
    resetStats() {
      events.length = 0
      limited = 0
    },
  }
}
