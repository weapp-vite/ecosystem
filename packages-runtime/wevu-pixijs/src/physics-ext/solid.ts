import type { XYZ } from '../3d/rotationTypes'
import type { Vector } from '../studio/dynamics/geometry'
import { add, cross, difference, dot, set } from '../3d/rigidMath'
import { checkVector, triangulate } from '../studio/dynamics/geometry'

/** 局部顶点以质心为原点；两个对称张量均按行存储，静态体为零矩阵。 */
export interface SolidHull {
  center: XYZ
  volume: number
  vertices: XYZ[]
  indices: number[]
  inertia: XYZ[]
  inverseInertia: XYZ[]
}

// 增量剖分可能保留最先插入的面内点或棱上点。只有关联法线张成三维的点才是顶点。
function hull(cloud: XYZ[]) {
  const faces = triangulate(cloud)
  if (cloud.length === 4) {
    return { vertices: cloud, faces }
  }
  const rank = new Uint8Array(cloud.length)
  const axes: XYZ[] = []
  const line: XYZ = [0, 0, 0]
  function visit(i: number, normal: XYZ) {
    if (!rank[i]) {
      axes[i] = normal
      rank[i] = 1
    }
    else if (rank[i] === 1) {
      cross(line, axes[i]!, normal)
      const length = Math.sqrt(dot(line, line))
      if (length > 1e-10) {
        axes[i] = [line[0] / length, line[1] / length, line[2] / length]
        rank[i] = 2
      }
    }
    else if (rank[i] === 2 && Math.abs(dot(axes[i]!, normal)) > 1e-10) {
      rank[i] = 3
    }
  }
  for (const { a, b, c, normal } of faces) {
    visit(a, normal)
    visit(b, normal)
    visit(c, normal)
  }
  const remap: number[] = []
  let count = 0
  let retriangulate = false
  for (let i = 0; i < cloud.length; i++) {
    if (rank[i] === 3) {
      remap[i] = count
      cloud[count++] = cloud[i]!
    }
    else if (rank[i]) {
      retriangulate = true
    }
  }
  if (count < 4) {
    throw new RangeError('Degenerate solid hull')
  }
  cloud.length = count
  if (retriangulate) {
    return { vertices: cloud, faces: triangulate(cloud) }
  }
  for (const face of faces) {
    face.a = remap[face.a]!
    face.b = remap[face.b]!
    face.c = remap[face.c]!
  }
  return { vertices: cloud, faces }
}

function faceArea(area: XYZ, edge: XYZ, a: Vector, b: Vector, c: Vector) {
  difference(area, b, a)
  difference(edge, c, a)
  cross(area, area, edge)
}

function symmetric(xx: number, yy: number, zz: number, xy: number, xz: number, yz: number): XYZ[] {
  return [[xx, xy, xz], [xy, yy, yz], [xz, yz, zz]]
}

// 分解为以质心为顶点的四面体。三条边向量为 a,b,c，s=a+b+c，
// 均匀四面体的二阶矩为 m(aaᵀ+bbᵀ+ccᵀ+ssᵀ)/20。
function tensors(vertices: XYZ[], indices: number[], mass: number, scale: number, volume6: number) {
  if (!mass) {
    return { inertia: symmetric(0, 0, 0, 0, 0, 0), inverseInertia: symmetric(0, 0, 0, 0, 0, 0) }
  }
  let xx = 0
  let yy = 0
  let zz = 0
  let xy = 0
  let xz = 0
  let yz = 0
  const normal: XYZ = [0, 0, 0]
  for (let i = 0; i < indices.length; i += 3) {
    const a = vertices[indices[i]!]!
    const b = vertices[indices[i + 1]!]!
    const c = vertices[indices[i + 2]!]!
    cross(normal, b, c)
    const weight = dot(a, normal) / volume6
    const x = a[0] + b[0] + c[0]
    const y = a[1] + b[1] + c[1]
    const z = a[2] + b[2] + c[2]
    xx += weight * (a[0] * a[0] + b[0] * b[0] + c[0] * c[0] + x * x)
    yy += weight * (a[1] * a[1] + b[1] * b[1] + c[1] * c[1] + y * y)
    zz += weight * (a[2] * a[2] + b[2] * b[2] + c[2] * c[2] + z * z)
    xy += weight * (a[0] * a[1] + b[0] * b[1] + c[0] * c[1] + x * y)
    xz += weight * (a[0] * a[2] + b[0] * b[2] + c[0] * c[2] + x * z)
    yz += weight * (a[1] * a[2] + b[1] * b[2] + c[1] * c[2] + y * z)
  }
  // 在单位尺度求伴随矩阵，避免质量和长度的高次幂进入行列式。
  const u = yy + zz
  const v = xx + zz
  const w = xx + yy
  const a = v * w - yz * yz
  const b = xy * w + xz * yz
  const c = xz * v + xy * yz
  const det = u * a - xy * b - xz * c
  const factor = mass * scale * scale / 20
  const inv = 1 / det / factor
  if (!(det > 0 && inv > 0 && Number.isFinite(inv) && Number.isFinite(factor))) {
    throw new RangeError('Invalid solid inertia')
  }
  return {
    inertia: symmetric(u * factor, v * factor, w * factor, -xy * factor, -xz * factor, -yz * factor),
    inverseInertia: symmetric(a * inv, (u * w - xz * xz) * inv, (u * v - xy * xy) * inv, b * inv, c * inv, (u * yz + xy * xz) * inv),
  }
}

/** 从无序点云构造均质凸实体，质心保留输入坐标。 */
export function solidHull(points: readonly Vector[], mass: number): SolidHull {
  if (points.length < 4 || !Number.isFinite(mass) || mass < 0) {
    throw new RangeError('Invalid solid hull')
  }
  const base = points[0]!
  let scale = 0
  const cloud = points.map((point): XYZ => {
    checkVector(point)
    const delta: XYZ = [0, 0, 0]
    difference(delta, point, base)
    scale = Math.max(scale, Math.abs(delta[0]), Math.abs(delta[1]), Math.abs(delta[2]))
    return delta
  })
  if (!(scale > 0 && Number.isFinite(scale))) {
    throw new RangeError('Invalid solid extent')
  }
  for (const p of cloud) {
    set(p, p[0] / scale, p[1] / scale, p[2] / scale)
  }
  const { vertices, faces } = hull(cloud)
  const indices: number[] = []
  const center: XYZ = [0, 0, 0]
  const area: XYZ = [0, 0, 0]
  const edge: XYZ = [0, 0, 0]
  let volume6 = 0
  for (const { a, b, c, normal } of faces) {
    const p = vertices[a]!
    const q = vertices[b]!
    const r = vertices[c]!
    faceArea(area, edge, p, q, r)
    if (dot(area, normal) > 0) {
      indices.push(a, b, c)
    }
    else {
      indices.push(a, c, b)
    }
    // 参考点是输入点之一，必在凸包内或边界上。
    const weight = Math.abs(dot(area, p))
    volume6 += weight
    add(center, p, weight)
    add(center, q, weight)
    add(center, r, weight)
  }
  const volume = volume6 / 6 * scale * scale * scale
  if (!(volume > 0 && Number.isFinite(volume))) {
    throw new RangeError('Invalid solid volume')
  }
  const divisor = 4 * volume6
  set(center, center[0] / divisor, center[1] / divisor, center[2] / divisor)
  for (const p of vertices) {
    difference(p, p, center)
  }
  const { inertia, inverseInertia } = tensors(vertices, indices, mass, scale, volume6)
  for (const p of vertices) {
    set(p, p[0] * scale, p[1] * scale, p[2] * scale)
  }
  set(center, base[0] + center[0] * scale, base[1] + center[1] * scale, base[2] + center[2] * scale)
  return { center, volume, vertices, indices, inertia, inverseInertia }
}

/** 将局部撞击点沿质心射线裁到各面以内，保留至少两成高度；每个外向三角面对应一个四面体。 */
export function splitHull({ vertices, indices, volume }: SolidHull, impact: Vector) {
  checkVector(impact)
  const scale = Math.max(Math.abs(impact[0]), Math.abs(impact[1]), Math.abs(impact[2])) || 1
  const direction: XYZ = [impact[0] / scale, impact[1] / scale, impact[2] / scale]
  const origin: XYZ = [0, 0, 0]
  const area: XYZ = [0, 0, 0]
  const edge: XYZ = [0, 0, 0]
  // 先按总体积归一化，避免六倍体积超出有限数范围。
  function fractionNormal(a: Vector, b: Vector, c: Vector) {
    faceArea(area, edge, a, b, c)
    set(area, area[0] / volume / 6, area[1] / volume / 6, area[2] / volume / 6)
  }
  const shards: { points: XYZ[], fraction: number }[] = []
  let distance = scale
  for (let i = 0; i < indices.length; i += 3) {
    const a = vertices[indices[i]!]!
    const b = vertices[indices[i + 1]!]!
    const c = vertices[indices[i + 2]!]!
    fractionNormal(a, b, c)
    const slope = dot(area, direction)
    if (slope > 0) {
      distance = Math.min(distance, 0.8 * dot(area, a) / slope)
    }
    shards.push({ points: [a, b, c, origin], fraction: 0 })
  }
  add(origin, direction, distance)
  for (const shard of shards) {
    const [a, b, c] = shard.points
    fractionNormal(a!, b!, c!)
    difference(edge, a!, origin)
    shard.fraction = dot(area, edge)
    if (!(shard.fraction > 0)) {
      throw new RangeError('Invalid solid fracture volume')
    }
  }
  return shards
}
