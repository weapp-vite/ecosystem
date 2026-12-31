import type { XYZ } from '../../3d/rotationTypes'
import type { Vector } from '../dynamics/geometry'
import type { ConvexHit3D } from '../dynamics/sweep'
import type { Body } from './penetrationSimplex'
import { add, cross, difference, dot, set } from '../../3d/rigidMath'
import { tolerance } from '../dynamics/axes'
import { checkVector } from '../dynamics/geometry'
import { createSimplex, unit, vector } from './penetrationSimplex'

export interface Penetration3D extends ConvexHit3D {
  /** 第一体平移前的世界接触点。 */
  pointA: XYZ
  /** 第二体的世界接触点，约为 pointA + normal × depth。 */
  pointB: XYZ
}

interface Face {
  a: number
  b: number
  c: number
  n: XYZ
  height: number
  u: number
  v: number
}

function margin(body: Body) {
  return 'axis' in body ? 0 : body.radius
}

function perpendicular(out: XYZ, axis: Vector) {
  if (Math.abs(axis[0]) < 0.8) {
    set(out, 0, axis[2], -axis[1])
  }
  else {
    set(out, -axis[2], 0, axis[0])
  }
  unit(out)
}

// 同步查询无用户回调。仅复用几何工作区，返回的法线与见证点均独立持有。
function createSolver() {
  const { points, offset, nearest, feature, vertex, sample, reduce, witness } = createSimplex()
  const faces: Face[] = []
  const horizon: number[] = []
  const normal = vector()
  const ab = vector()
  const ac = vector()
  const temp = vector()
  let count = 0

  function face(a: number, b: number, c: number, opposite?: number) {
    const f = faces[count] ?? (faces[count] = { a, b, c, n: vector(), height: 0, u: 0, v: 0 })
    const p = points[a]!.p
    difference(ab, points[b]!.p, p)
    difference(ac, points[c]!.p, p)
    cross(f.n, ab, ac)
    const area = unit(f.n)
    if (!area) {
      return
    }
    count++
    // 同一平面可被剖成多个三角形；只有包含原点垂足的那个才能重建见证点。
    cross(temp, ac, p)
    f.u = dot(temp, f.n) / area
    cross(temp, p, ab)
    f.v = dot(temp, f.n) / area
    f.height = dot(f.n, p)
    f.a = a
    f.b = b
    f.c = c
    if (opposite !== undefined && dot(f.n, points[opposite]!.p) > f.height) {
      f.b = c
      f.c = b
      const swap = f.u
      f.u = f.v
      f.v = swap
      f.height = -f.height
      set(f.n, -f.n[0], -f.n[1], -f.n[2])
    }
  }

  // 反向边互相抵消，留下朝向一致的可见区域轮廓。
  function edge(a: number, b: number) {
    for (let i = 0; i < horizon.length; i += 2) {
      if (horizon[i] === b && horizon[i + 1] === a) {
        horizon[i] = horizon[horizon.length - 2]!
        horizon[i + 1] = horizon[horizon.length - 1]!
        horizon.length -= 2
        return
      }
    }
    horizon.push(a, b)
  }

  function expand(index: number) {
    const p = points[index]!.p
    horizon.length = 0
    for (let i = count - 1; i >= 0; i--) {
      const f = faces[i]!
      difference(temp, p, points[f.a]!.p)
      if (dot(f.n, temp) > tolerance * 0.1) {
        edge(f.a, f.b)
        edge(f.b, f.c)
        edge(f.c, f.a)
        faces[i] = faces[--count]!
        faces[count] = f
      }
    }
    for (let i = 0; i < horizon.length; i += 2) {
      face(horizon[i]!, horizon[i + 1]!, index)
    }
  }

  function seed(a: Body, b: Body, size: number) {
    // 原点恰在边或面上时，选择离当前仿射空间更远的一侧，四面体允许原点在边界上。
    for (let i = size; i < 4; i++) {
      difference(ab, points[1]!.p, points[0]!.p)
      if (i === 2) {
        unit(ab)
        perpendicular(normal, ab)
      }
      else {
        difference(ac, points[2]!.p, points[0]!.p)
        cross(normal, ab, ac)
        unit(normal)
      }
      const height = sample(a, b, normal, i)
      set(normal, -normal[0], -normal[1], -normal[2])
      if (sample(a, b, normal, i + 1) > height) {
        const swap = points[i]!
        points[i] = points[i + 1]!
        points[i + 1] = swap
      }
    }
    count = 0
    face(0, 1, 2, 3)
    face(0, 1, 3, 2)
    face(0, 2, 3, 1)
    face(1, 2, 3, 0)
  }

  function epa(a: Body, b: Body, size: number) {
    seed(a, b, size)
    // 闭合三角凸面体的面数 ≤ 2V−4，数值退化不能无限扩张轮廓。
    for (let i = 4; i < 260 && count <= 2 * i - 4; i++) {
      let best: Face | undefined
      for (let j = 0; j < count; j++) {
        const f = faces[j]!
        if ((!best || f.height < best.height) && f.u >= -1e-10 && f.v >= -1e-10 && f.u + f.v <= 1 + 1e-10) {
          best = f
        }
      }
      if (!best) {
        break
      }
      // 最近面距离是下界，真实支撑平面是可分离的上界；不能把内接多面体的面距当最终深度。
      const upper = sample(a, b, best.n, i)
      if (upper - best.height <= 1e-9) {
        feature(best.a, best.b, best.c, best.u, best.v)
        set(normal, ...best.n)
        return upper
      }
      expand(i)
    }
    throw new RangeError('EPA contact did not converge')
  }

  // 共轴时整圈侧面等距，直接求圆柱差集的最近边界，避免 EPA 细分整圈。
  function parallel(axis: Vector, ra: number, rb: number, ha: number, hb: number) {
    const along = dot(offset, axis)
    cross(temp, axis, offset)
    cross(temp, temp, axis)
    const length = unit(temp)
    const side = ra + rb - length
    const cap = ha + hb - Math.abs(along)
    if (side < 0 || cap < 0) {
      return
    }
    if (!length) {
      perpendicular(temp, axis)
    }
    const radial = side < cap ? 1 : length / (ra + rb)
    const axial = side < cap ? along / (ha + hb) : along < 0 ? -1 : 1
    if (side < cap) {
      set(normal, -temp[0], -temp[1], -temp[2])
    }
    else {
      set(normal, -axial * axis[0], -axial * axis[1], -axial * axis[2])
    }
    const v = vertex(0)
    set(v.a, 0, 0, 0)
    set(v.b, 0, 0, 0)
    add(v.a, temp, radial * ra)
    add(v.b, temp, -radial * rb)
    add(v.a, axis, axial * ha)
    add(v.b, axis, -axial * hb)
    feature(0)
    return Math.min(side, cap)
  }

  // 将另一圆柱投影到垂直 axis 的平面：轴段 + 椭圆。令 x=sin(angle) 为法线在投影轴上的分量，
  // 支撑距离为常数 + c*x + r*sqrt(1-s²x²) - gap*sqrt(1-x²)。二阶导至多从负转正一次。
  function side(axis: Vector, sine: number, half: number, radius: number, gap: number, out: XYZ) {
    cross(temp, normal, axis)
    const lateral = dot(temp, offset)
    const c = half * sine - Math.abs(lateral)
    const curve = radius * sine * sine
    if (c >= curve / Math.sqrt(1 - sine * sine)) {
      return 0
    }
    let upper = Math.PI / 2
    if (gap > 0) {
      const ratio = gap < curve ? (gap / curve) ** (2 / 3) : 1
      let lower = Math.asin(Math.sqrt((1 - ratio) / (1 - ratio * sine * sine)))
      for (let i = 0; i < 48; i++) {
        const mid = (lower + upper) / 2
        const x = Math.sin(mid)
        const derivative = c + gap * Math.tan(mid) - curve * x / Math.sqrt(1 - sine * sine * x * x)
        if (derivative < 0) {
          lower = mid
        }
        else {
          upper = mid
        }
      }
    }
    const x = Math.sin(upper)
    const y = Math.cos(upper)
    set(out, 0, 0, 0)
    add(out, normal, y)
    add(out, temp, lateral < 0 ? x : -x)
    return c * x + x * x * (gap / (1 + y) - curve / (1 + Math.sqrt(1 - sine * sine * x * x)))
  }

  function axial(a: Body, b: Body, axis: Vector) {
    const other = 'axis' in a ? b : a
    if (!('axis' in other) && !other.radius) {
      return
    }
    const ra = 'axis' in a ? a.radius : 0
    const rb = 'axis' in b ? b.radius : 0
    const ha = 'axis' in a ? a.halfLength : a.edges[0]!.length / 2
    const hb = 'axis' in b ? b.halfLength : b.edges[0]!.length / 2
    const u = 'axis' in a ? a.axis : a.edges[0]!.direction
    const v = 'axis' in b ? b.axis : b.edges[0]!.direction
    // 先消去近似平行分量，避免两个 O(1) 的乘积相减后再除以极小的夹角正弦。
    set(temp, ...v)
    add(temp, u, dot(u, v) > 0 ? -1 : 1)
    cross(normal, u, temp)
    const sine = unit(normal)
    if (sine < 1e-14) {
      return parallel(axis, ra, rb, ha, hb)
    }
    // 两轴公垂足若各能容纳一颗完整内切球，球间穿透下界恰好等于侧面支撑上界。
    cross(temp, normal, u)
    const tb = -dot(temp, offset) / sine
    const ta = dot(offset, u) + tb * dot(u, v)
    const separation = dot(offset, normal)
    if (separation > 0) {
      set(normal, -normal[0], -normal[1], -normal[2])
    }
    if (Math.abs(ta) > ha - ra || Math.abs(tb) > hb - rb) {
      // 深穿透且轴近似平行时，整圈支撑距离几乎相同。考察两个轴向分量均 < 1/2 的赤道带。
      // 令 R=ra+rb，若两分量都非零，向第一轴转动的支撑二阶导 ≤ rb*sin²/(√3/2)³ - R/2 < 0，
      // 不可能取极小值。故带内只需在两个垂轴大圆上求解。
      const sum = ra + rb
      const distance = Math.hypot(...offset)
      if (sine > 0.2 || ha < ra || hb < rb || distance > sum / 2) {
        return
      }
      const gap = Math.abs(separation)
      const first = side(u, sine, hb, rb, gap, ab)
      const second = side(v, sine, ha, ra, gap, ac)
      const change = Math.min(0, first, second)
      // 带外两轴向分量绝对值 t 均 > 0.29，故 t + √(1-t²) ≥ 1 + √(1-t²)/4。
      // 后一项可抵消偏移的径向投影。只有该下界也不小于候选深度时才提前结束。
      let loss = distance
      if (distance <= ra / 4) {
        loss = Math.min(loss, Math.abs(dot(offset, u)))
      }
      if (distance <= rb / 4) {
        loss = Math.min(loss, Math.abs(dot(offset, v)))
      }
      if ((ha + hb - sum) / 4 - loss < change - gap) {
        return
      }
      if (change < 0) {
        set(normal, ...(first < second ? ab : ac))
        const height = sample(a, b, normal, 0)
        const p = points[0]!
        // 一侧为棱上支撑点，另一侧沿母线移动到与之相对的位置。
        if (first < second) {
          add(p.a, u, dot(p.p, u))
        }
        else {
          add(p.b, v, -dot(p.p, v))
        }
        feature(0)
        return height
      }
    }
    const p = vertex(0)
    set(p.a, 0, 0, 0)
    set(p.b, 0, 0, 0)
    add(p.a, u, ta)
    add(p.b, v, tb)
    add(p.a, normal, -ra)
    add(p.b, normal, rb)
    feature(0)
    return ra + rb - Math.abs(separation)
  }

  function gjk(a: Body, b: Body, radius: number) {
    set(normal, -offset[0], -offset[1], -offset[2])
    if (!unit(normal)) {
      set(normal, 1, 0, 0)
    }
    let size = 0
    let distance = Infinity
    for (let i = 0; i < 96; i++) {
      const height = sample(a, b, normal, size)
      if (height + radius < -tolerance) {
        return null
      }
      if (height + distance <= tolerance) {
        return height
      }
      size = reduce(size + 1)
      distance = Math.hypot(...nearest)
      if (size === 4 || distance <= tolerance) {
        if (size === 1) {
          return height
        }
        if (!('axis' in a) && !('axis' in b) && a.radius && b.radius) {
          // 两轴段相交时差集至多是二维平行四边形，沿垂线移出两半径之和即是最短距离。
          cross(normal, a.edges[0]!.direction, b.edges[0]!.direction)
          if (unit(normal) < 1e-14) {
            set(normal, ...(a.edges[0]!.length ? a : b).normals[0]!)
          }
          return 0
        }
        return epa(a, b, size)
      }
      set(normal, -nearest[0] / distance, -nearest[1] / distance, -nearest[2] / distance)
    }
    throw new RangeError('GJK contact did not converge')
  }

  function depth(a: Body, b: Body): ConvexHit3D | null {
    checkVector(a.position)
    checkVector(b.position)
    difference(offset, b.position, a.position)
    for (let i = 0; i < 3; i++) {
      if (offset[i]! + b.bounds[0][i]! > a.bounds[1][i]! + tolerance || offset[i]! + b.bounds[1][i]! < a.bounds[0][i]! - tolerance) {
        return null
      }
    }
    const radius = margin(a) + margin(b)
    const axis = 'axis' in a ? a.axis : 'axis' in b ? b.axis : undefined
    const distance = (axis && axial(a, b, axis)) ?? gjk(a, b, radius)
    return distance === null || distance + radius < -tolerance ? null : { normal: [...normal], time: 0, depth: Math.max(0, distance + radius) }
  }

  function contact(a: Body, b: Body): Penetration3D | null {
    const hit = depth(a, b)
    return hit && {
      ...hit,
      pointA: witness('a', a.position, normal, -margin(a)),
      pointB: witness('b', b.position, normal, margin(b)),
    }
  }
  return { depth, contact }
}

const solver = /* @__PURE__ */ createSolver()
export const contactDepth = solver.depth

/**
 * 任意顺序的凸包、胶囊或有限圆柱静态接触。GJK 排除分离，EPA 求核心穿透，
 * 以支撑上界作为第一体的分离距离（收敛间隙 ≤ 1e-9 世界单位）。相切也返回接触，分离返回 null。
 */
export const penetration3D = solver.contact
