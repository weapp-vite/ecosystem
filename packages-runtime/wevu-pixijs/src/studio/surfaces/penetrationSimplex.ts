import type { XYZ } from '../../3d/rotationTypes'
import type { ConvexBody3D, Vector } from '../dynamics/geometry'
import type { Cylinder3D } from './cylinder'
import { add, cross, difference, dot, set } from '../../3d/rigidMath'

export type Body = Cylinder3D | ConvexBody3D
export type SupportShape = Pick<Cylinder3D, 'axis' | 'radius' | 'halfLength'> | Pick<ConvexBody3D, 'vertices' | 'edges' | 'radius'>

export function vector(): XYZ {
  return [0, 0, 0]
}
export function unit(v: XYZ) {
  const length = Math.hypot(...v)
  if (length) {
    set(v, v[0] / length, v[1] / length, v[2] / length)
  }
  return length
}

// 胶囊仅取轴段。球形膨胀对所有单位方向的支撑值贡献相同，在求出核心体的有符号距离后统一补回。
function support(out: XYZ, body: SupportShape, d: Vector, sign: number) {
  if ('axis' in body) {
    // 双叉积在近乎平行于轴线时也不会放大轴向舍入误差。
    cross(out, body.axis, d)
    cross(out, out, body.axis)
    const length = Math.hypot(...out)
    const s = length > 1e-14 ? sign * body.radius / length : 0
    set(out, s * out[0], s * out[1], s * out[2])
    add(out, body.axis, Math.sign(dot(body.axis, d)) * sign * body.halfLength)
    return
  }
  let best = -Infinity
  let point = body.vertices[0]!
  for (const v of body.vertices) {
    const projection = sign * dot(v, d)
    if (projection > best) {
      best = projection
      point = v
    }
  }
  set(out, ...point)
}

interface Vertex {
  p: XYZ
  a: XYZ
  b: XYZ
}

/** 保留 B−A 的支撑点和原始局部点，避免先加世界坐标再相减损失精度。 */
export function createSimplex() {
  const points: Vertex[] = []
  const offset = vector()
  const nearest = vector()
  const ab = vector()
  const ac = vector()
  const n = vector()
  const candidate = vector()
  const weights = [0, 0, 0]
  const indices = [0, 0, 0]
  let best = Infinity

  function vertex(i: number) {
    return points[i] ?? (points[i] = { p: vector(), a: vector(), b: vector() })
  }

  function sample(a: SupportShape, b: SupportShape, d: Vector, i: number) {
    const v = vertex(i)
    support(v.a, a, d, -1)
    support(v.b, b, d, 1)
    difference(v.p, v.b, v.a)
    add(v.p, offset, 1)
    return dot(v.p, d)
  }

  function feature(i: number, j = i, k = i, u = 0, v = 0) {
    indices[0] = i
    indices[1] = j
    indices[2] = k
    weights[0] = 1 - u - v
    weights[1] = u
    weights[2] = v
  }

  function test(p: Vector, i: number, j?: number, k?: number, u?: number, v?: number) {
    const distance = dot(p, p)
    if (distance < best) {
      best = distance
      set(nearest, ...p)
      feature(i, j, k, u, v)
    }
  }

  // GJK 的最近特征。保留原点所在的边或三角形，EPA 会沿其正交补扩展，而不能直接判作相切。
  function reduce(count: number) {
    best = Infinity
    let inside = count === 4
    for (let i = 0; i < count; i++) {
      const a = points[i]!.p
      test(a, i)
      for (let j = i + 1; j < count; j++) {
        difference(ab, points[j]!.p, a)
        const t = -dot(a, ab) / dot(ab, ab)
        if (t > 0 && t < 1) {
          set(candidate, ...a)
          add(candidate, ab, t)
          test(candidate, i, j, i, t)
        }
        for (let k = j + 1; k < count; k++) {
          difference(ac, points[k]!.p, a)
          cross(n, ab, ac)
          const area = dot(n, n)
          const height = dot(n, a)
          if (inside) {
            const opposite = dot(n, points[6 - i - j - k]!.p) - height
            if (!opposite || opposite * height > 0) {
              inside = false
            }
          }
          if (!area) {
            continue
          }
          cross(candidate, ac, a)
          const u = dot(candidate, n)
          cross(candidate, a, ab)
          const v = dot(candidate, n)
          if (u >= 0 && v >= 0 && u + v <= area) {
            const scale = height / area
            set(candidate, n[0] * scale, n[1] * scale, n[2] * scale)
            test(candidate, i, j, k, u / area, v / area)
          }
        }
      }
    }
    if (inside) {
      return 4
    }
    // 特征的非重复下标递增，可原地换到前面，尾部对象留给下一次支撑查询。
    const size = indices[1] === indices[0] ? 1 : indices[2] === indices[0] ? 2 : 3
    for (let i = 0; i < size; i++) {
      const source = indices[i]!
      const old = points[i]!
      points[i] = points[source]!
      points[source] = old
    }
    indices[0] = 0
    indices[1] = size > 1 ? 1 : 0
    indices[2] = size > 2 ? 2 : 0
    return size
  }

  function witness(key: 'a' | 'b', position: Vector, normal: Vector, margin: number) {
    const out = vector()
    for (let i = 0; i < 3; i++) {
      const weight = weights[i]!
      if (weight) {
        add(out, points[indices[i]!]![key], weight)
      }
    }
    add(out, normal, margin)
    add(out, position, 1)
    return out
  }

  return { points, offset, nearest, feature, vertex, sample, reduce, witness }
}
