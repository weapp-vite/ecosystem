import type { Mesh3D, WorldPlane3D } from './types'

/** 沿平行光方向投影世界坐标。返回阴影点；背光侧或非有限输入返回 null，不改写 out。 */
export function createPlanarShadow3D(plane: WorldPlane3D, direction: readonly [number, number, number]) {
  const [a, b, c] = plane.normal
  const [x, y, z] = direction
  const dot = a * x + b * y + c * z
  const [px, py, pz] = plane.point
  if (!Number.isFinite(dot) || !plane.point.every(Number.isFinite) || Math.abs(dot) <= 1e-6 * Math.hypot(a, b, c) * Math.hypot(x, y, z)) {
    throw new RangeError('Invalid shadow plane or grazing light')
  }
  return (point: Readonly<Mesh3D['position']>, out: Mesh3D['position']) => {
    const t = ((px - point[0]) * a + (py - point[1]) * b + (pz - point[2]) * c) / dot
    if (t < 0 || !Number.isFinite(t)) {
      return null
    }
    out[0] = point[0] + x * t
    out[1] = point[1] + y * t
    out[2] = point[2] + z * t
    return out
  }
}
