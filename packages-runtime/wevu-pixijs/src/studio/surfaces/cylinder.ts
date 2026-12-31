import type { XYZ } from '../../3d/rotationTypes'
import type { ConvexBody3D, ConvexPose3D, Vector } from '../dynamics/geometry'
import type { ConvexHit3D } from '../dynamics/sweep'
import type { RaySurface3D } from './ray'
import { add, difference, dot, set } from '../../3d/rigidMath'
import { tolerance } from '../dynamics/axes'
import { checkVector, rotate } from '../dynamics/geometry'
import { contactDepth } from './penetration'
import { rayHit, unitRay } from './ray'

export interface Cylinder3D extends RaySurface3D {
  readonly position: XYZ
  readonly axis: Vector
  readonly radius: number
  readonly halfLength: number
  readonly bounds: ConvexBody3D['bounds']
}

/** 有限实心圆柱，局部轴为 Y，两端为平面。射线从内部发出时取出口，法线始终朝外。 */
export function createCylinder3D(radius: number, halfLength: number, pose: ConvexPose3D = {}): Cylinder3D {
  if (!(radius > 0 && halfLength > 0 && Number.isFinite(radius + halfLength))) {
    throw new RangeError('Invalid cylinder dimensions')
  }
  const position: XYZ = pose.position ? [...pose.position] : [0, 0, 0]
  checkVector(position)
  const axis: XYZ = [0, 1, 0]
  rotate([axis], pose)
  const extent: XYZ = [0, 0, 0]
  for (let i = 0; i < 3; i++) {
    extent[i] = Math.abs(axis[i]!) * halfLength + radius * Math.hypot(axis[(i + 1) % 3]!, axis[(i + 2) % 3]!)
  }
  const d: XYZ = [0, 0, 0]
  const p: XYZ = [0, 0, 0]
  const tangent: XYZ = [0, 0, 0]
  const n: XYZ = [0, 0, 0]
  return {
    position,
    axis,
    radius,
    halfLength,
    bounds: [[-extent[0], -extent[1], -extent[2]], extent],
    raycast(origin, direction, limit = Infinity, out) {
      checkVector(position)
      unitRay(d, origin, direction, limit)
      difference(p, origin, position)
      const y = dot(p, axis)
      const dy = dot(d, axis)
      add(p, axis, -y)
      set(tangent, ...d)
      add(tangent, axis, -dy)
      const a = dot(tangent, tangent)
      let near = -Infinity
      let far = Infinity
      if (Math.abs(dy) > 1e-15) {
        const cap = dy > 0 ? halfLength : -halfLength
        near = (-cap - y) / dy
        far = (cap - y) / dy
      }
      else if (Math.abs(y) > halfLength + tolerance) {
        return null
      }
      let enter = -Infinity
      let exit = Infinity
      if (a > 1e-30) {
        const center = -dot(p, tangent) / a
        set(n, ...p)
        add(n, tangent, center)
        const r2 = radius * radius - dot(n, n)
        if (r2 < -tolerance * radius) {
          return null
        }
        const span = Math.sqrt(Math.max(0, r2) / a)
        enter = center - span
        exit = center + span
      }
      else if (Math.hypot(...p) > radius + tolerance) {
        return null
      }
      const first = Math.max(enter, near)
      const last = Math.min(exit, far)
      const onFace = Math.abs(Math.abs(y) - halfLength) <= tolerance || Math.abs(Math.hypot(...p) - radius) <= tolerance
      const distance = onFace && first <= 0 && last >= 0 ? 0 : first >= -tolerance ? Math.max(0, first) : last
      if (first > last + tolerance || distance < 0 || distance > limit) {
        return null
      }
      if (Math.abs(Math.abs(y + distance * dy) - halfLength) <= tolerance) {
        const sign = y + distance * dy > 0 ? 1 : -1
        set(n, sign * axis[0], sign * axis[1], sign * axis[2])
      }
      else {
        add(p, tangent, distance)
        set(n, p[0] / radius, p[1] / radius, p[2] / radius)
      }
      return rayHit(origin, d, distance, n, -1, out)
    },
  }
}

/** 圆柱静态接触。与 penetration3D 共用 GJK/EPA 窄相，不分配见证点。 */
export const collideCylinder3D: (a: Cylinder3D, b: Cylinder3D | ConvexBody3D) => ConvexHit3D | null = contactDepth
