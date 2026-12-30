import type { XYZ } from '../../3d/rotationTypes'
import type { Vector } from '../dynamics/geometry'
import { add, set } from '../../3d/rigidMath'
import { checkVector } from '../dynamics/geometry'

export interface SurfaceRayHit3D {
  /** 世界空间距离，不受射线方向长度影响。 */
  distance: number
  point: XYZ
  normal: XYZ
  /** 原始三角形编号，圆柱为 -1。 */
  triangle: number
}

export interface RaySurface3D {
  /** 取 [0, maxDistance] 内的首次交点；可传 out 复用，未命中不改写。 */
  raycast: (origin: Vector, direction: Vector, maxDistance?: number, out?: SurfaceRayHit3D) => SurfaceRayHit3D | null
}

export function unitRay(out: XYZ, origin: Vector, direction: Vector, limit: number) {
  checkVector(origin)
  const length = Math.hypot(...direction)
  if (!(limit >= 0 && length > 0 && Number.isFinite(length))) {
    throw new RangeError('Expected nonzero direction and nonnegative ray length')
  }
  set(out, direction[0] / length, direction[1] / length, direction[2] / length)
}

export function rayHit(origin: Vector, direction: Vector, distance: number, normal: Vector, triangle: number, out?: SurfaceRayHit3D) {
  const hit: SurfaceRayHit3D = out ?? { point: [0, 0, 0], normal: [0, 0, 0], triangle, distance }
  hit.distance = distance
  hit.triangle = triangle
  set(hit.point, ...origin)
  add(hit.point, direction, distance)
  set(hit.normal, ...normal)
  return hit
}
