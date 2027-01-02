import type { XYZ } from '../3d/rotationTypes'
import type { SurfaceRayHit3D } from '../studio/surfaces/ray'
import type { Solid, SpatialState } from './spatialBody'
import { add, cross, difference, dot, set } from '../3d/rigidMath'
import { tolerance } from '../studio/dynamics/axes'
import { toWorld, xyz } from './spatialBody'

/** 沿单位悬架方向查询最近支撑面。等距保留在先的刚体；结果和向量在下一次查询时复用。 */
export function createWheelCast() {
  const start = xyz()
  const direction = xyz()
  const ab = xyz()
  const ac = xyz()
  const offset = xyz()
  const p = xyz()
  const local = { distance: 0, triangle: -1, point: xyz(), normal: xyz() }
  let buffer: (SurfaceRayHit3D & { body: SpatialState }) | undefined

  // 实体三角面绕序朝外。凸体只有一个入口，只测正面即可排除从内部射出的背面。
  function castSolid({ vertices, indices }: Solid, limit: number) {
    for (let i = 0; i < indices.length; i += 3) {
      const a = vertices[indices[i]!]!
      difference(ab, vertices[indices[i + 1]!]!, a)
      difference(ac, vertices[indices[i + 2]!]!, a)
      cross(p, direction, ac)
      const det = dot(ab, p)
      if (det <= 0) {
        continue
      }
      difference(offset, start, a)
      const u = dot(offset, p) / det
      if (u < -tolerance || u > 1 + tolerance) {
        continue
      }
      cross(p, offset, ab)
      const v = dot(direction, p) / det
      if (v < -tolerance || u + v > 1 + tolerance) {
        continue
      }
      const distance = dot(ac, p) / det
      if (distance < 0 || distance > limit) {
        continue
      }
      cross(p, ab, ac)
      const size = Math.hypot(...p)
      if (det < 1e-14 * size) {
        continue
      }
      set(local.normal, p[0] / size, p[1] / size, p[2] / size)
      local.distance = distance
      local.triangle = i / 3
      return local
    }
  }

  return (items: readonly SpatialState[], owner: SpatialState, origin: XYZ, down: XYZ, length: number, disabled: (a: SpatialState, b: SpatialState) => boolean) => {
    let best: typeof buffer
    let limit = length
    for (const body of items) {
      if (body === owner || disabled(owner, body)) {
        continue
      }
      difference(start, origin, body.position)
      const reach = body.radius + limit + tolerance
      if (dot(start, start) > reach * reach) {
        continue
      }
      const [x, y, z] = body.axes
      set(start, dot(start, x), dot(start, y), dot(start, z))
      set(direction, dot(down, x), dot(down, y), dot(down, z))
      const hit = body.mesh ? body.mesh.raycast(start, direction, limit, local) : castSolid(body.solid!, limit)
      if (!hit || (best && hit.distance === limit)) {
        continue
      }
      limit = hit.distance
      best = (buffer ??= { body, distance: 0, triangle: -1, point: xyz(), normal: xyz() })
      best.body = body
      best.distance = limit
      best.triangle = hit.triangle
      toWorld(best.normal, body.axes, hit.normal)
    }
    if (best) {
      set(best.point, ...origin)
      add(best.point, down, limit)
    }
    return best
  }
}
