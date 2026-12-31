import { createBlend } from './dragonBlend'

interface Point {
  x: number
  y: number
}

// 用二的幂缩放，不改变尾数；最大有限数的指数为 1023。
function unitFor(extent: number) {
  return 2 ** Math.min(1023, Math.ceil(Math.log2(extent || 1)))
}

function side(a: Point, b: Point, x: number, y: number, scale = 1) {
  const left = (b.x - a.x) * (y - scale * a.y)
  const right = (b.y - a.y) * (x - scale * a.x)
  // 用乘积的舍入误差判共线，避免十进制坐标产生面积近零的伪三角形。
  const area = left - right
  return Math.abs(area) <= 4 * Number.EPSILON * (Math.abs(left) + Math.abs(right)) ? 0 : area
}

function projection(a: Point, b: Point, x: number, y: number, scale: number) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  // 远处先投影再减去起点，避免与边垂直的巨大偏移吞掉沿边分量。
  return scale === 1
    ? (x - a.x) * dx + (y - a.y) * dy
    : (x * dx + y * dy) - scale * (a.x * dx + a.y * dy)
}

// 按坐标扫过排序点，凸链每弹出一个顶点就补齐一片三角形。
// 保留共线顶点，让边上的每个片段（包括全体共线时）都能独立选中。
function triangulate(points: Point[]) {
  const triangles: number[] = []
  function chain(direction: number) {
    const stack: number[] = []
    for (let i = 0; i < points.length; i++) {
      const point = points[i]!
      while (stack.length > 1) {
        const a = stack[stack.length - 2]!
        const b = stack[stack.length - 1]!
        if (direction * side(points[a]!, points[b]!, point.x, point.y) >= 0) {
          break
        }
        triangles.push(a, b, i)
        stack.pop()
      }
      stack.push(i)
    }
    return stack
  }
  const hull = chain(1)
  const upper = chain(-1)
  for (let i = upper.length - 2; i > 0; i--) {
    hull.push(upper[i]!)
  }
  return { triangles, hull }
}

// 凸包逆时针排列。通过相邻边的投影区间区分顶点与边，避免远处两个平方距离舍入成相同值。
function projectHull(points: Point[], hull: number[], weights: Float64Array, x: number, y: number, scale: number) {
  let previous = points[hull[hull.length - 1]!]!
  for (let i = 0; i < hull.length; i++) {
    const from = hull[i]!
    const to = hull[(i + 1) % hull.length]!
    const a = points[from]!
    const b = points[to]!
    const forward = projection(a, b, x, y, scale)
    if (forward <= 0 && projection(a, previous, x, y, scale) <= 0) {
      weights[from] = 1
      return
    }
    if (forward > 0 && side(a, b, x, y, scale) <= 0) {
      const back = projection(b, a, x, y, scale)
      if (back >= 0) {
        weights[to] = forward / (forward + back)
        weights[from] = 1 - weights[to]
        return
      }
    }
    previous = a
  }
}

function plane(points: Point[]) {
  const weights = new Float64Array(points.length)
  if (points.length < 2) {
    weights.fill(1)
    return () => weights
  }
  // 等比例缩放保留欧氏距离的次序，防止直接计算面积时溢出或下溢。
  let extent = 0
  for (const point of points) {
    extent = Math.max(extent, Math.abs(point.x), Math.abs(point.y))
  }
  const unit = unitFor(extent)
  points.sort((a, b) => a.x - b.x || a.y - b.y)
  for (let i = 0; i < points.length; i++) {
    const point = points[i]!
    point.x /= unit
    point.y /= unit
    const previous = points[i - 1]
    if (previous && previous.x === point.x && previous.y === point.y) {
      throw new RangeError('Duplicate DragonBones blend position')
    }
  }
  const { triangles, hull } = triangulate(points)
  return (parameterX: number, parameterY: number) => {
    weights.fill(0)
    const distance = Math.max(Math.abs(parameterX), Math.abs(parameterY))
    if (distance > extent) {
      const outer = unitFor(distance)
      projectHull(points, hull, weights, parameterX / outer, parameterY / outer, unit / outer)
      return weights
    }
    const x = parameterX / unit
    const y = parameterY / unit
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i]!
      const b = triangles[i + 1]!
      const c = triangles[i + 2]!
      // 三点按索引递增；共享边始终同向计算，使两侧的判定互补。
      const u = side(points[b]!, points[c]!, x, y)
      const v = -side(points[a]!, points[c]!, x, y)
      const w = side(points[a]!, points[b]!, x, y)
      if ((u >= 0 && v >= 0 && w >= 0) || (u <= 0 && v <= 0 && w <= 0)) {
        const sum = u + v + w
        if (!sum) {
          continue
        }
        weights[a] = u / sum
        weights[b] = v / sum
        weights[c] = w / sum
        return weights
      }
    }
    projectHull(points, hull, weights, x, y, 1)
    return weights
  }
}

/**
 * 传给 createDragonBones2D 的 blend 选项。除普通与一维混合外，
 * wevu 扩展的 2d / 2 片段以 40 号轨的 x、y 定位，按三角形重心插值，域外投影到凸包。
 * 根参数取自 parameterX、parameterY 或每次采样调用的 parameters，子参数取自 42 号轨。
 */
export const dragonBonesBlendSpace2D = /* @__PURE__ */ createBlend(plane)
