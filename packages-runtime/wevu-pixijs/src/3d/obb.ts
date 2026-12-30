import type { Contact, Rotating, XYZ } from './rotationTypes'
import { add, cross, difference, dot } from './rigidMath'

function vector(): XYZ {
  return [0, 0, 0]
}

function scale(out: XYZ, a: XYZ, s: number) {
  out[0] = a[0] * s
  out[1] = a[1] * s
  out[2] = a[2] * s
}

function clamp(x: number, half: number) {
  return Math.max(-half, Math.min(half, x))
}

function projection(box: Rotating, axis: XYZ) {
  const { axes, halfSize } = box
  return Math.abs(dot(axis, axes[0])) * halfSize[0]
    + Math.abs(dot(axis, axes[1])) * halfSize[1]
    + Math.abs(dot(axis, axes[2])) * halfSize[2]
}

// 接触距离可能远小于刚体本身。平方进入非正规数时，先按 2 的幂放大，
// 在放大后的尺度求单位法线，只把距离还原到世界单位。原向量允许与输出共用。
function contactNormal(out: XYZ, v: XYZ) {
  let squared = dot(v, v)
  let factor = 1
  if (squared < 2.2250738585072014e-308) {
    factor = 2 ** 600
    scale(out, v, factor)
    v = out
    squared = dot(v, v)
  }
  const length = Math.sqrt(squared)
  if (length) {
    scale(out, v, 1 / length)
  }
  else {
    out[0] = 1
    out[1] = out[2] = 0
  }
  return length / factor
}

function sphereContact(sphere: Rotating, other: Rotating, out: Contact, sign: number, delta: XYZ) {
  const { normal, point } = out
  difference(delta, sphere.position, other.position)
  let depth: number
  if (other.radius) {
    depth = sphere.radius + other.radius - contactNormal(normal, delta)
  }
  else {
    // 累加球心超出各面部分；球心在盒内时改用最近面的外法线。
    normal[0] = normal[1] = normal[2] = 0
    let gap = -Infinity
    let face = 0
    for (let i = 0; i < 3; i++) {
      const axis = other.axes[i]!
      const x = dot(delta, axis)
      const excess = Math.abs(x) - other.halfSize[i]!
      if (excess > gap) {
        gap = excess
        face = i
      }
      if (excess > 0) {
        add(normal, axis, x < 0 ? -excess : excess)
      }
    }
    if (gap > 0) {
      depth = sphere.radius - contactNormal(normal, normal)
    }
    else {
      const axis = other.axes[face]!
      scale(normal, axis, dot(delta, axis) < 0 ? -1 : 1)
      depth = sphere.radius - gap
    }
  }
  if (depth < -1e-12 * sphere.radius) {
    return -1
  }
  scale(point, sphere.position, 1)
  add(point, normal, depth * 0.5 - sphere.radius)
  scale(normal, normal, sign)
  return Math.max(0, depth)
}

function edgeCenter(box: Rotating, edge: number, normal: XYZ, sign: number, out: XYZ) {
  scale(out, box.position, 1)
  for (let i = 0; i < 3; i++) {
    if (i !== edge) {
      const axis = box.axes[i]!
      add(out, axis, (dot(axis, normal) < 0 ? -sign : sign) * box.halfSize[i]!)
    }
  }
}

function edgePoint(a: Rotating, b: Rotating, i: number, j: number, out: Contact, q: XYZ, delta: XYZ, tmp: XYZ) {
  const { normal, point } = out
  edgeCenter(a, i, normal, -1, point)
  edgeCenter(b, j, normal, 1, q)
  difference(delta, q, point)
  const u = a.axes[i]!
  const v = b.axes[j]!
  // 在公垂线的正交平面求交，避免近似平行时计算 1 - cos²。
  cross(tmp, v, normal)
  let s = clamp(dot(delta, tmp) / dot(u, tmp), a.halfSize[i]!)
  const cosine = dot(u, v)
  const t = clamp(s * cosine - dot(delta, v), b.halfSize[j]!)
  s = clamp(dot(delta, u) + t * cosine, a.halfSize[i]!)
  add(point, u, s)
  add(q, v, t)
  add(point, q, 1)
  scale(point, point, 0.5)
}

function clip(src: XYZ[], dst: XYZ[], count: number, axis: XYZ, sign: number, limit: number) {
  let previous = src[count - 1]!
  let d = sign * dot(previous, axis) - limit
  let size = 0
  for (let i = 0; i < count; i++) {
    const current = src[i]!
    const e = sign * dot(current, axis) - limit
    if ((d < 0 && e > 0) || (d > 0 && e < 0)) {
      const cut = dst[size++]!
      difference(cut, current, previous)
      scale(cut, cut, d / (d - e))
      add(cut, previous, 1)
    }
    if (e <= 0) {
      scale(dst[size++]!, current, 1)
    }
    previous = current
    d = e
  }
  return size
}

// 以首点为扇心按三角形面积加权；退化成线段或单点时取顶点平均。
function centroid(vertices: XYZ[], count: number, normal: XYZ, out: XYZ, u: XYZ, v: XYZ, tmp: XYZ) {
  const origin = vertices[0]!
  out[0] = out[1] = out[2] = 0
  let area = 0
  for (let i = 2; i < count; i++) {
    difference(u, vertices[i - 1]!, origin)
    difference(v, vertices[i]!, origin)
    cross(tmp, u, v)
    const weight = Math.abs(dot(tmp, normal))
    area += weight
    add(out, u, weight)
    add(out, v, weight)
  }
  if (area) {
    scale(out, out, 1 / (3 * area))
    add(out, origin, 1)
  }
  else {
    for (let i = 0; i < count; i++) {
      add(out, vertices[i]!, 1 / count)
    }
  }
}

/** 创建复用裁剪缓冲区的窄相检测器。返回穿透深度，相切为零，分离为 -1；法线从 B 指向 A。 */
export function createObbContact() {
  const delta = vector()
  const axis = vector()
  const tmp = vector()
  // 四边形经四个侧面和一个接触面裁剪，每次至多增加一个顶点。
  const polygon = Array.from({ length: 9 }, vector)
  const buffer = Array.from({ length: 9 }, vector)

  function facePoint(ref: Rotating, inc: Rotating, face: number, sign: number, out: Contact, tolerance: number) {
    const { normal, point } = out
    let incident = 0
    for (let i = 1; i < 3; i++) {
      if (Math.abs(dot(normal, inc.axes[i]!)) > Math.abs(dot(normal, inc.axes[incident]!))) {
        incident = i
      }
    }
    const inward = inc.axes[incident]!
    difference(delta, inc.position, ref.position)
    add(delta, inward, (sign * dot(normal, inward) > 0 ? -1 : 1) * inc.halfSize[incident]!)
    const u = (incident + 1) % 3
    const v = (incident + 2) % 3
    for (let i = 0; i < 4; i++) {
      const vertex = polygon[i]!
      scale(vertex, delta, 1)
      add(vertex, inc.axes[u]!, (i === 0 || i === 3 ? -1 : 1) * inc.halfSize[u]!)
      add(vertex, inc.axes[v]!, (i < 2 ? -1 : 1) * inc.halfSize[v]!)
    }
    let count = 4
    for (let i = 0; i < 3 && count; i++) {
      if (i !== face) {
        const side = ref.axes[i]!
        const limit = ref.halfSize[i]! + tolerance
        count = clip(polygon, buffer, count, side, 1, limit)
        if (count) {
          count = clip(buffer, polygon, count, side, -1, limit)
        }
      }
    }
    const height = ref.halfSize[face]!
    if (count) {
      count = clip(polygon, buffer, count, normal, sign, height + tolerance)
    }
    if (count) {
      centroid(buffer, count, normal, point, delta, axis, tmp)
      // 保留整个裁剪多边形。沿参考面法线取两表面的中点，缓冲区由世界复用。
      out.count = count
      for (let i = 0; i < count; i++) {
        const vertex = buffer[i]!
        const p = out.points[i]!
        scale(p, vertex, 1)
        add(p, normal, (sign * height - dot(vertex, normal)) * 0.5)
        add(p, ref.position, 1)
      }
    }
    else {
      // 深度嵌入时入射面可能错开，取参考面上离入射中心最近的点。
      point[0] = point[1] = point[2] = 0
      for (let i = 0; i < 3; i++) {
        const side = ref.axes[i]!
        add(point, side, clamp(dot(delta, side), ref.halfSize[i]!))
      }
    }
    add(point, normal, (sign * height - dot(point, normal)) * 0.5)
    add(point, ref.position, 1)
  }

  return (a: Rotating, b: Rotating, out: Contact): number => {
    out.count = 0
    if (a.radius) {
      return sphereContact(a, b, out, 1, delta)
    }
    if (b.radius) {
      return sphereContact(b, a, out, -1, delta)
    }
    difference(delta, a.position, b.position)
    // 扫轴只裁掉一个方向。先按当前世界包围盒剔除另外两轴的大间隙。
    for (let i = 0; i < 3; i++) {
      if (Math.abs(delta[i]!) > (a.extent[i]! + b.extent[i]!) * (1 + 1e-12)) {
        return -1
      }
    }
    // 两个无旋转盒体的六条面轴只有三条不同方向，棱叉积也不产生新方向。
    const aligned = !(a.rotation[0] || a.rotation[1] || a.rotation[2] || b.rotation[0] || b.rotation[1] || b.rotation[2])
    let best = Infinity
    let feature = 0
    let tolerance = 0
    // 先测六个面法线，再测九对棱的叉积；等深时优先面接触。
    for (let k = 0; k < (aligned ? 3 : 15); k++) {
      let n: XYZ
      if (k < 6) {
        n = k < 3 ? a.axes[k]! : b.axes[k - 3]!
      }
      else {
        cross(axis, a.axes[Math.floor((k - 6) / 3)]!, b.axes[k % 3]!)
        const length2 = dot(axis, axis)
        if (length2 < 1e-24) {
          continue
        }
        scale(axis, axis, 1 / Math.sqrt(length2))
        n = axis
      }
      const span = aligned ? a.halfSize[k]! + b.halfSize[k]! : projection(a, n) + projection(b, n)
      const distance = dot(delta, n)
      const depth = span - Math.abs(distance)
      const epsilon = span * 1e-12
      if (depth < -epsilon) {
        return -1
      }
      if (depth < best - epsilon) {
        best = depth
        feature = k
        tolerance = epsilon
        scale(out.normal, n, distance < 0 ? -1 : 1)
      }
    }
    if (aligned) {
      // 直接求重叠矩形；仍保留四个边缘约束，不把偏心碰撞退化为单点。
      out.count = 4
      for (let k = 0; k < 3; k++) {
        const lo = Math.max(a.position[k]! - a.halfSize[k]!, b.position[k]! - b.halfSize[k]!)
        const hi = Math.min(a.position[k]! + a.halfSize[k]!, b.position[k]! + b.halfSize[k]!)
        const mid = k === feature ? a.position[k]! - out.normal[k]! * (a.halfSize[k]! - best / 2) : (lo + hi) / 2
        out.point[k] = mid
        for (let i = 0; i < 4; i++) {
          out.points[i]![k] = k === feature ? mid : k === (feature + 1) % 3 ? (i === 1 || i === 2 ? hi : lo) : (i < 2 ? lo : hi)
        }
      }
    }
    else if (feature < 3) {
      facePoint(a, b, feature, -1, out, tolerance)
    }
    else if (feature < 6) {
      facePoint(b, a, feature - 3, 1, out, tolerance)
    }
    else {
      edgePoint(a, b, Math.floor((feature - 6) / 3), feature % 3, out, axis, delta, tmp)
    }
    return Math.max(0, best)
  }
}
