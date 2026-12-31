import type { ScreenRay } from '../../3d/matrices'
import type { Mesh3D } from '../../3d/types'
import type { MeshPickGeometry3D } from './picker'
import { writeModel } from '../../3d/matrices'

export type PickTransform = Pick<Mesh3D, 'position' | 'rotation' | 'scale'>

export interface FaceHit {
  triangle: number
  u: number
  v: number
  nx: number
  ny: number
  nz: number
  inverse: Float64Array
}

const boxes = new WeakMap<MeshPickGeometry3D, Float64Array>()

function bounds(geometry: MeshPickGeometry3D) {
  let box = boxes.get(geometry)
  if (!box) {
    const p = geometry.positions
    box = new Float64Array([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity])
    for (let i = 0; i < p.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const value = p[i + j]!
        box[j] = Math.min(box[j]!, value)
        box[j + 3] = Math.max(box[j + 3]!, value)
      }
    }
    boxes.set(geometry, box)
  }
  return box
}

/** 在模型局部求交，不归一化局部方向，保留相机深度或世界距离。临时变形不读写静态包围盒。 */
export function intersect(ray: ScreenRay, mesh: PickTransform, geometry: MeshPickGeometry3D, matrix: Float32Array, local: Float64Array, closest: number, face?: FaceHit, deformed?: Float32Array) {
  writeModel(matrix, mesh)
  const x = ray.x - matrix[12]!
  const y = ray.y - matrix[13]!
  const z = ray.z - matrix[14]!
  const box = deformed ? undefined : bounds(geometry)
  let enter = ray.near
  let exit = closest
  for (let i = 0; i < 3; i++) {
    // 直接对绘制用的浮点矩阵取逆；极端非均匀缩放会放大假设各列严格正交的误差。
    const j = (i + 1) % 3 * 4
    const k = (i + 2) % 3 * 4
    const a = matrix[j + 1]! * matrix[k + 2]! - matrix[j + 2]! * matrix[k + 1]!
    const b = matrix[j + 2]! * matrix[k]! - matrix[j]! * matrix[k + 2]!
    const c = matrix[j]! * matrix[k + 1]! - matrix[j + 1]! * matrix[k]!
    const inv = 1 / (matrix[i * 4]! * a + matrix[i * 4 + 1]! * b + matrix[i * 4 + 2]! * c)
    if (!Number.isFinite(inv) || !Number.isFinite(matrix[12 + i])) {
      throw new RangeError('Expected a finite invertible mesh transform')
    }
    if (face) {
      face.inverse[i * 3] = a * inv
      face.inverse[i * 3 + 1] = b * inv
      face.inverse[i * 3 + 2] = c * inv
    }
    const o = (a * x + b * y + c * z) * inv
    const d = (a * ray.dx + b * ray.dy + c * ray.dz) * inv
    local[i] = o
    local[i + 3] = d
    if (!box) {
      continue
    }
    const min = box[i]!
    const max = box[i + 3]!
    const pad = (max - min) * 1e-9
    if (d === 0) {
      if (o < min - pad || o > max + pad) {
        return closest
      }
    }
    else {
      const lo = (min - pad - o) / d
      const hi = (max + pad - o) / d
      enter = Math.max(enter, Math.min(lo, hi))
      exit = Math.min(exit, Math.max(lo, hi))
      if (enter > exit) {
        return closest
      }
    }
  }
  // 与 PBR 一样双面求交。共享边两侧允许极小舍入误差，以免点在两面之间漏选。
  const { indices } = geometry
  const p = deformed ?? geometry.positions
  const ox = local[0]!
  const oy = local[1]!
  const oz = local[2]!
  const dx = local[3]!
  const dy = local[4]!
  const dz = local[5]!
  const count = indices?.length ?? p.length / 3
  for (let i = 0; i < count; i += 3) {
    const a = (indices ? indices[i]! : i) * 3
    const b = (indices ? indices[i + 1]! : i + 1) * 3
    const c = (indices ? indices[i + 2]! : i + 2) * 3
    const ux = p[b]! - p[a]!
    const uy = p[b + 1]! - p[a + 1]!
    const uz = p[b + 2]! - p[a + 2]!
    const vx = p[c]! - p[a]!
    const vy = p[c + 1]! - p[a + 1]!
    const vz = p[c + 2]! - p[a + 2]!
    const px = dy * vz - dz * vy
    const py = dz * vx - dx * vz
    const pz = dx * vy - dy * vx
    const det = ux * px + uy * py + uz * pz
    if (Math.abs(det) <= Number.EPSILON * (Math.abs(ux * px) + Math.abs(uy * py) + Math.abs(uz * pz))) {
      continue
    }
    const tx = ox - p[a]!
    const ty = oy - p[a + 1]!
    const tz = oz - p[a + 2]!
    const u = (tx * px + ty * py + tz * pz) / det
    if (u < -1e-9 || u > 1 + 1e-9) {
      continue
    }
    const qx = ty * uz - tz * uy
    const qy = tz * ux - tx * uz
    const qz = tx * uy - ty * ux
    const v = (dx * qx + dy * qy + dz * qz) / det
    if (v >= -1e-9 && u + v <= 1 + 1e-9) {
      const depth = (vx * qx + vy * qy + vz * qz) / det
      if (depth >= ray.near && depth < closest) {
        closest = depth
        if (face) {
          face.triangle = i / 3
          face.u = u
          face.v = v
          face.nx = uy * vz - uz * vy
          face.ny = uz * vx - ux * vz
          face.nz = ux * vy - uy * vx
        }
      }
    }
  }
  return closest
}
