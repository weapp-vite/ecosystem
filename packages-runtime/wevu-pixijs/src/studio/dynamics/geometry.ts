import type { XYZ } from '../../3d/rotationTypes'
import { cross, difference, dot, set } from '../../3d/rigidMath'

export type Vector = Readonly<XYZ>

/** 先绕局部原点按 Mesh3D 的 XYZ 欧拉角（弧度）旋转，再平移。 */
export interface ConvexPose3D {
  position?: Vector
  rotation?: Vector
}

interface Edge {
  readonly start: Vector
  readonly end: Vector
  readonly direction: Vector
  readonly length: number
}

/** 由工厂生成。局部几何已烘入旋转，可直接修改 position 平移而不必重建。 */
export interface ConvexBody3D {
  readonly position: XYZ
  readonly vertices: readonly Vector[]
  readonly edges: readonly Edge[]
  readonly normals: readonly Vector[]
  /** 已计入半径的局部包围盒，仅用于快速排除远处物体。 */
  readonly bounds: readonly [min: Vector, max: Vector]
  /** 凸包为零，胶囊为轴线向外扩张的半径。 */
  readonly radius: number
}

export function checkVector(v: Vector) {
  if (!Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError('Expected finite 3D coordinates')
  }
}

function makeBody({ position = [0, 0, 0] }: ConvexPose3D, vertices: Vector[], edges: Edge[], normals: Vector[], radius: number): ConvexBody3D {
  checkVector(position)
  const min: XYZ = [Infinity, Infinity, Infinity]
  const max: XYZ = [-Infinity, -Infinity, -Infinity]
  for (const v of vertices) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, v[i]! - radius)
      max[i] = Math.max(max[i]!, v[i]! + radius)
    }
  }
  return { position: [...position], vertices, edges, normals, radius, bounds: [min, max] }
}

export function rotate(points: XYZ[], { rotation }: ConvexPose3D) {
  if (!rotation) {
    return
  }
  checkVector(rotation)
  const [x, y, z] = rotation
  const sx = Math.sin(x)
  const cx = Math.cos(x)
  const sy = Math.sin(y)
  const cy = Math.cos(y)
  const sz = Math.sin(z)
  const cz = Math.cos(z)
  for (const p of points) {
    const v = p[1] * cx - p[2] * sx
    const w = p[1] * sx + p[2] * cx
    const u = p[0] * cy + w * sy
    set(p, u * cz - v * sz, u * sz + v * cz, w * cy - p[0] * sy)
  }
}

function between(a: Vector, b: Vector): XYZ {
  return [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
}

function normalize(v: XYZ) {
  const length = Math.sqrt(dot(v, v))
  if (length > 0) {
    set(v, v[0] / length, v[1] / length, v[2] / length)
  }
  return length
}

function edge(start: Vector, end: Vector): Edge {
  const direction = between(start, end)
  const length = normalize(direction)
  return { start, end, direction, length }
}

/** 胶囊局部轴为 Y，halfLength 是两球心间距的一半；取零时为球。 */
export function createCapsule3D(radius: number, halfLength: number, pose: ConvexPose3D = {}): ConvexBody3D {
  if (!(radius > 0 && halfLength >= 0 && Number.isFinite(radius + halfLength))) {
    throw new RangeError('Invalid capsule dimensions')
  }
  const vertices: XYZ[] = [[0, -halfLength, 0], [0, halfLength, 0]]
  rotate(vertices, pose)
  const axis = edge(vertices[0]!, vertices[1]!)
  // 共轴重叠时最近点差为零，保留一个垂直方向作为最小平移轴。
  const perpendicular: XYZ = [1, 0, 0]
  if (axis.length) {
    cross(perpendicular, axis.direction, Math.abs(axis.direction[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0])
    normalize(perpendicular)
  }
  return makeBody(pose, vertices, [axis], [perpendicular], radius)
}

interface Face {
  a: number
  b: number
  c: number
  normal: XYZ
}

// 以距离点、直线、平面最远的候选依次构造非退化四面体，不依赖输入顺序或去重。
function seed(points: Vector[]) {
  const origin = points[0]!
  const delta: XYZ = [0, 0, 0]
  const axis: XYZ = [0, 0, 0]
  const indices = [0]
  let tolerance = 0
  for (let dimension = 0; dimension < 3; dimension++) {
    let best = 0
    let farthest = 0
    for (let i = 1; i < points.length; i++) {
      difference(delta, points[i]!, origin)
      if (dimension === 1) {
        cross(delta, delta, axis)
      }
      const distance = dimension === 2 ? Math.abs(dot(delta, axis)) : Math.sqrt(dot(delta, delta))
      if (distance > best) {
        best = distance
        farthest = i
      }
    }
    if (!(best > tolerance)) {
      throw new RangeError('Convex hull requires four non-coplanar points')
    }
    indices.push(farthest)
    if (dimension === 0) {
      tolerance = best * 1e-10
      difference(axis, points[farthest]!, origin)
    }
    else if (dimension === 1) {
      difference(delta, points[farthest]!, origin)
      cross(axis, axis, delta)
    }
    normalize(axis)
  }
  return { indices, tolerance }
}

/** 成对消去共享边，剩余有向边即为新顶点所见区域的轮廓。 */
function toggle(edges: Map<number, [number, number]>, a: number, b: number, size: number) {
  const key = Math.min(a, b) * size + Math.max(a, b)
  if (!edges.delete(key)) {
    edges.set(key, [a, b])
  }
}

/** 对已校验的点云构造凸包；法线朝外，三角形索引本身不保证绕序。 */
export function triangulate(points: Vector[]) {
  const { indices, tolerance } = seed(points)
  const inside: XYZ = [0, 0, 0]
  for (const i of indices) {
    const p = points[i]!
    set(inside, inside[0] + p[0] / 4, inside[1] + p[1] / 4, inside[2] + p[2] / 4)
  }
  const faces: Face[] = []
  function face(a: number, b: number, c: number) {
    const start = points[a]!
    const normal = between(start, points[b]!)
    cross(normal, normal, between(start, points[c]!))
    if (!normalize(normal)) {
      return
    }
    if (dot(normal, between(start, inside)) > 0) {
      set(normal, -normal[0], -normal[1], -normal[2])
    }
    faces.push({ a, b, c, normal })
  }
  const [, b, c, d] = indices
  face(0, b!, c!)
  face(0, b!, d!)
  face(0, c!, d!)
  face(b!, c!, d!)
  const horizon = new Map<number, [number, number]>()
  const delta: XYZ = [0, 0, 0]
  for (let i = 1; i < points.length; i++) {
    if (indices.includes(i)) {
      continue
    }
    horizon.clear()
    for (let j = faces.length - 1; j >= 0; j--) {
      const f = faces[j]!
      difference(delta, points[i]!, points[f.a]!)
      if (dot(f.normal, delta) > tolerance) {
        toggle(horizon, f.a, f.b, points.length)
        toggle(horizon, f.b, f.c, points.length)
        toggle(horizon, f.c, f.a, points.length)
        faces[j] = faces[faces.length - 1]!
        faces.pop()
      }
    }
    for (const [a, b] of horizon.values()) {
      face(a, b, i)
    }
  }
  return faces
}

/** 从无序的局部点云增量构造三维实心凸包；忽略内部点，退化点云抛出 RangeError。 */
export function createConvexHull3D(points: readonly Vector[], pose: ConvexPose3D = {}): ConvexBody3D {
  if (points.length < 4) {
    throw new RangeError('Convex hull requires four non-coplanar points')
  }
  const cloud = points.map((point): XYZ => {
    checkVector(point)
    return [...point]
  })
  rotate(cloud, pose)
  const faces = triangulate(cloud)
  const vertices = new Set<Vector>()
  const edges: Edge[] = []
  const normals: Vector[] = []
  const adjacent = new Map<number, Vector>()
  const axis: XYZ = [0, 0, 0]
  function visit(a: number, b: number, normal: Vector) {
    const key = Math.min(a, b) * cloud.length + Math.max(a, b)
    const other = adjacent.get(key)
    if (!other) {
      adjacent.set(key, normal)
      return
    }
    cross(axis, normal, other)
    if (dot(axis, axis) > 1e-24) {
      vertices.add(cloud[a]!)
      vertices.add(cloud[b]!)
      edges.push(edge(cloud[a]!, cloud[b]!))
    }
  }
  for (const { a, b, c, normal } of faces) {
    visit(a, b, normal)
    visit(b, c, normal)
    visit(c, a, normal)
    if (!normals.some((n) => {
      cross(axis, n, normal)
      return dot(axis, axis) < 1e-24
    })) {
      normals.push(normal)
    }
  }
  return makeBody(pose, [...vertices], edges, normals, 0)
}
