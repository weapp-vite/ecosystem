import type { XYZ } from '../../3d/rotationTypes'
import type { ConvexBody3D, ConvexPose3D, Vector } from '../dynamics/geometry'
import type { ConvexMotion3D } from '../dynamics/motion'
import type { ConvexHit3D } from '../dynamics/sweep'
import type { Cylinder3D } from './cylinder'
import type { RaySurface3D } from './ray'
import { add, cross, difference, dot, set } from '../../3d/rigidMath'
import { tolerance } from '../dynamics/axes'
import { checkVector, rotate } from '../dynamics/geometry'
import { spinning, sweepSpinning } from '../dynamics/motion'
import { sweepConvex3D } from '../dynamics/sweep'
import { collideCylinder3D } from './cylinder'
import { castCylinder, cylinderSpan, cylinderSpin } from './cylinderSweep'
import { rayHit, unitRay } from './ray'

export interface SurfaceContact3D extends ConvexHit3D {
  /** 从零开始的原始三角形编号。 */
  triangle: number
}

export interface TriangleMesh3D extends RaySurface3D {
  /** 双面薄壳，返回最深接触面；凹角处可沿法线修正后再次查询。 */
  collide: (body: ConvexBody3D | Cylinder3D) => SurfaceContact3D | null
  /** 固定朝向连续平移，时间相同时优先最深接触。blockingOnly 为真时忽略不阻挡位移的切触和分离。 */
  sweep: (body: ConvexBody3D | Cylinder3D, delta: Vector, blockingOnly?: boolean) => SurfaceContact3D | null
  /** 绕随位移移动的世界支点连续转动，返回首次接触；收敛与误差约定同 sweepConvexMotion3D。 */
  sweepMotion: (body: ConvexBody3D | Cylinder3D, motion: ConvexMotion3D) => SurfaceContact3D | null
}

interface Face {
  a: XYZ
  b: XYZ
  c: XYZ
  normal: XYZ
}

interface Node {
  low: XYZ
  high: XYZ
  start: number
  end: number
  skip: number
}

const zero: Vector = [0, 0, 0]

// 按最长轴的重心中位数二分；先序布局中，未相交的节点可直接跳过整棵子树。
function build(faces: Face[]) {
  const nodes: Node[] = []
  const order = new Uint32Array(faces.length)
  for (let i = 0; i < order.length; i++) {
    order[i] = i
  }
  function split(start: number, end: number) {
    const low: XYZ = [Infinity, Infinity, Infinity]
    const high: XYZ = [-Infinity, -Infinity, -Infinity]
    for (let i = start; i < end; i++) {
      const { a, b, c } = faces[order[i]!]!
      for (let j = 0; j < 3; j++) {
        low[j] = Math.min(low[j]!, a[j]!, b[j]!, c[j]!)
        high[j] = Math.max(high[j]!, a[j]!, b[j]!, c[j]!)
      }
    }
    const node = { low, high, start, end, skip: 0 }
    nodes.push(node)
    if (end - start > 6) {
      let axis = 0
      for (let i = 1; i < 3; i++) {
        if (high[i]! - low[i]! > high[axis]! - low[axis]!) {
          axis = i
        }
      }
      order.subarray(start, end).sort((i, j) => {
        const u = faces[i]!
        const v = faces[j]!
        return (u.a[axis]! - v.a[axis]!) + (u.b[axis]! - v.b[axis]!) + (u.c[axis]! - v.c[axis]!)
      })
      const mid = Math.floor((start + end) / 2)
      node.end = start
      split(start, mid)
      split(mid, end)
    }
    node.skip = nodes.length
  }
  split(0, faces.length)
  return { nodes, order }
}

// 同一索引只保留一个可写三角形窄相代理，避免为每个面常驻三套棱信息。
export function createTriangleProxy() {
  const vertices: XYZ[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  const edges = vertices.map((start, i) => ({ start, end: vertices[(i + 1) % 3]!, length: 0, direction: [0, 0, 0] as XYZ }))
  const normals: Vector[] = []
  const low: XYZ = [0, 0, 0]
  const high: XYZ = [0, 0, 0]
  const body: ConvexBody3D = { position: [0, 0, 0], vertices, edges, normals, radius: 0, bounds: [low, high] }
  const sides: XYZ[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  return ({ a, b, c, normal }: Face, planar: boolean) => {
    set(body.position, ...a)
    difference(vertices[1]!, b, a)
    difference(vertices[2]!, c, a)
    normals[0] = normal
    normals.length = 1
    for (const edge of edges) {
      difference(edge.direction, edge.end, edge.start)
      edge.length = Math.hypot(...edge.direction)
      const d = edge.direction
      set(d, d[0] / edge.length, d[1] / edge.length, d[2] / edge.length)
    }
    for (let i = 0; i < 3; i++) {
      low[i] = Math.min(0, vertices[1]![i]!, vertices[2]![i]!)
      high[i] = Math.max(0, vertices[1]![i]!, vertices[2]![i]!)
      // 两个三角形共面时，棱叉积不能在平面内分离它们；双方都需补测边法线。
      if (planar) {
        cross(sides[i]!, normal, edges[i]!.direction)
        normals.push(sides[i]!)
      }
    }
    return body
  }
}

// 沿面滑动时，圆角扫掠会在共面接缝前以极小的入射角提前收敛。
// 仅当整个物体都在面外时才能排除；跨越面所在平面的真实边缘仍可阻挡。
function glidesAlong(body: ConvexBody3D | Cylinder3D, { a, normal }: Face, delta: Vector, offset: XYZ) {
  if (Math.abs(dot(delta, normal)) > 1e-12) {
    return false
  }
  difference(offset, body.position, a)
  const shift = dot(offset, normal)
  if ('axis' in body) {
    return Math.abs(shift) >= cylinderSpan(body, normal) - tolerance
  }
  let low = Infinity
  let high = -Infinity
  for (const v of body.vertices) {
    const distance = dot(v, normal) + shift
    low = Math.min(low, distance)
    high = Math.max(high, distance)
  }
  return low >= body.radius - tolerance || high <= tolerance - body.radius
}

function index(faces: Face[]): TriangleMesh3D {
  const { nodes, order } = build(faces)
  const facet = createTriangleProxy()
  const low: XYZ = [0, 0, 0]
  const high: XYZ = [0, 0, 0]
  const d: XYZ = [0, 0, 0]
  const p: XYZ = [0, 0, 0]
  const u: XYZ = [0, 0, 0]
  const v: XYZ = [0, 0, 0]
  const n: XYZ = [0, 0, 0]
  function query(body: ConvexBody3D | Cylinder3D, delta: Vector, blockingOnly = false, rotation?: ConvexMotion3D['rotation']) {
    checkVector(body.position)
    checkVector(delta)
    const cylinder = 'axis' in body
    const turn = rotation && cylinder ? cylinderSpin(body, rotation) : undefined
    const tumble = rotation && !cylinder ? spinning(body, rotation) : undefined
    const spin = turn ?? tumble
    // 任一顶点的弦长不超过弧长或直径。reach 量到实际转轴，含偏心支点；
    // 位移垂直于转轴，故每个坐标还可按该坐标轴在旋转平面上的投影收紧。
    for (let i = 0; i < 3; i++) {
      const padding = tolerance + (spin ? spin.reach * Math.min(2, spin.angle) * Math.hypot(spin.unit[(i + 1) % 3]!, spin.unit[(i + 2) % 3]!) : 0)
      low[i] = body.position[i]! + body.bounds[0][i]! + Math.min(0, delta[i]!) - padding
      high[i] = body.position[i]! + body.bounds[1][i]! + Math.max(0, delta[i]!) + padding
    }
    let best: ConvexHit3D | null = null
    let triangle = -1
    for (let k = 0; k < nodes.length;) {
      const node = nodes[k]!
      if (low[0] > node.high[0] || high[0] < node.low[0] || low[1] > node.high[1] || high[1] < node.low[1] || low[2] > node.high[2] || high[2] < node.low[2]) {
        k = node.skip
        continue
      }
      k++
      for (let i = node.start; i < node.end; i++) {
        const id = order[i]!
        const face = faces[id]!
        if (blockingOnly && glidesAlong(body, face, delta, p)) {
          continue
        }
        const target = facet(face, !cylinder && !body.radius && body.vertices.length === 3)
        const hit = cylinder
          ? delta === zero && !turn ? collideCylinder3D(body, target) : castCylinder(body, target, delta, turn)
          : tumble ? sweepSpinning(body, target, delta, tumble) : sweepConvex3D(body, target, delta)
        if (!hit || (blockingOnly && dot(hit.normal, delta) >= -1e-12)) {
          continue
        }
        if (!best || hit.time < best.time || (hit.time === best.time && (hit.depth > best.depth || (hit.depth === best.depth && id < triangle)))) {
          best = hit
          triangle = id
        }
      }
    }
    return best && { ...best, triangle }
  }
  return {
    collide: body => query(body, zero),
    sweep: query,
    sweepMotion: (body, motion) => query(body, motion.delta ?? zero, false, motion.rotation),
    raycast(origin, direction, limit = Infinity, out) {
      unitRay(d, origin, direction, limit)
      let closest = limit
      let triangle = -1
      for (let k = 0; k < nodes.length;) {
        const node = nodes[k]!
        let near = 0
        let far = closest
        for (let i = 0; i < 3; i++) {
          const lo = node.low[i]! - origin[i]!
          const hi = node.high[i]! - origin[i]!
          const speed = d[i]!
          if (speed) {
            near = Math.max(near, (speed > 0 ? lo : hi) / speed)
            far = Math.min(far, (speed > 0 ? hi : lo) / speed)
          }
          else if (lo > tolerance || hi < -tolerance) {
            near = Infinity
            far = 0
            break
          }
        }
        if (near > far + tolerance) {
          k = node.skip
          continue
        }
        k++
        for (let i = node.start; i < node.end; i++) {
          const id = order[i]!
          const { a, b, c, normal } = faces[id]!
          const speed = dot(d, normal)
          if (Math.abs(speed) < 1e-14) {
            continue
          }
          difference(p, origin, a)
          const t = -dot(p, normal) / speed
          if (t < 0 || t > closest || (t === closest && triangle >= 0 && id > triangle)) {
            continue
          }
          add(p, d, t)
          difference(u, b, a)
          difference(v, c, a)
          cross(n, u, v)
          const area = dot(n, normal)
          cross(n, p, v)
          const s = dot(n, normal) / area
          cross(n, u, p)
          const r = dot(n, normal) / area
          if (s >= -tolerance && r >= -tolerance && s + r <= 1 + tolerance) {
            closest = t
            triangle = id
          }
        }
      }
      if (triangle < 0) {
        return null
      }
      const normal = faces[triangle]!.normal
      const sign = dot(d, normal) > 0 ? -1 : 1
      set(n, normal[0] * sign, normal[1] * sign, normal[2] * sign)
      return rayHit(origin, d, closest, n, triangle, out)
    },
  }
}

function facets(points: XYZ[], pose: ConvexPose3D) {
  rotate(points, pose)
  if (pose.position) {
    checkVector(pose.position)
    for (const p of points) {
      add(p, pose.position, 1)
    }
  }
  const faces: Face[] = []
  const v: XYZ = [0, 0, 0]
  function face(i: number, j: number, k: number) {
    const a = points[i]
    const b = points[j]
    const c = points[k]
    if (!a || !b || !c) {
      throw new RangeError('Invalid triangle index')
    }
    const normal: XYZ = [0, 0, 0]
    difference(normal, b, a)
    difference(v, c, a)
    cross(normal, normal, v)
    const length = Math.hypot(...normal)
    if (!(length > 0 && Number.isFinite(length))) {
      throw new RangeError('Degenerate triangle')
    }
    set(normal, normal[0] / length, normal[1] / length, normal[2] / length)
    faces.push({ a, b, c, normal })
  }
  return { faces, face }
}

/** 创建静态双面网格，复制 XYZ 交错坐标并烘入变换。三角索引从零开始；射线法线朝向射线起点。 */
export function createTriangleMesh3D(positions: ArrayLike<number>, indices: ArrayLike<number>, pose: ConvexPose3D = {}): TriangleMesh3D {
  if (!indices.length || indices.length % 3 || positions.length % 3) {
    throw new RangeError('Expected XYZ positions and triangle indices')
  }
  const points: XYZ[] = []
  for (let i = 0; i < positions.length; i += 3) {
    const p: XYZ = [positions[i]!, positions[i + 1]!, positions[i + 2]!]
    checkVector(p)
    points.push(p)
  }
  const { faces, face } = facets(points, pose)
  for (let i = 0; i < indices.length; i += 3) {
    face(indices[i]!, indices[i + 1]!, indices[i + 2]!)
  }
  return index(faces)
}

/** X 方向为列，Z 方向为行；行优先的 Y 采样，每格沿 (x+1,z) 到 (x,z+1) 的对角线剖分。 */
export function createHeightfield3D(heights: ArrayLike<number>, columns: number, cellSize = 1, pose: ConvexPose3D = {}): TriangleMesh3D {
  const rows = heights.length / columns
  if (!(columns >= 2 && rows >= 2 && Number.isInteger(columns) && Number.isInteger(rows) && cellSize > 0 && Number.isFinite(cellSize))) {
    throw new RangeError('Expected rectangular heightfield and positive cell size')
  }
  const points: XYZ[] = []
  for (let i = 0; i < heights.length; i++) {
    const p: XYZ = [(i % columns) * cellSize, heights[i]!, Math.floor(i / columns) * cellSize]
    checkVector(p)
    points.push(p)
  }
  const { faces, face } = facets(points, pose)
  for (let z = 0; z < rows - 1; z++) {
    for (let x = 0; x < columns - 1; x++) {
      const i = z * columns + x
      face(i, i + columns, i + 1)
      face(i + 1, i + columns, i + columns + 1)
    }
  }
  return index(faces)
}
