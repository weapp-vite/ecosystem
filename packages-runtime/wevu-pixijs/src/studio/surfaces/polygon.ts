import { planarLength } from './planar'

type Point = readonly [number, number]
export type Polygon = readonly Point[]

export interface PolygonContact2D {
  /** 第一体的单位脱离方向。 */
  normal: Point
  depth: number
  /** 加到第一体所有顶点上的最小分离位移。 */
  mtv: Point
  /** 应用 mtv 后接触点（接触线段取中点）。 */
  point: Point
}

export interface PolygonSweep2D extends PolygonContact2D {
  /** 首次接触占本次位移的比例，范围 [0, 1]。起点已接触或重叠时为 0。 */
  fraction: number
}

// 只在支撑线上选取切向极值，避免把细长斜边的包围盒中心当成接触点。
function supportSpan(polygon: Polygon, x: number, y: number, sign: number) {
  let best = -Infinity
  let low = Infinity
  let high = -Infinity
  for (const [u, v] of polygon) {
    const d = (x * u + y * v) * sign
    const t = x * v - y * u
    const epsilon = 8 * Number.EPSILON * (Math.abs(u) + Math.abs(v))
    if (d > best + epsilon) {
      low = high = t
    }
    else if (d >= best - epsilon) {
      low = Math.min(low, t)
      high = Math.max(high, t)
    }
    best = Math.max(best, d)
  }
  return { low, high, best }
}

interface Interval {
  dx: number
  dy: number
  enter: number
  exit: number
  depth: number
  x: number
  y: number
}

// 两投影区间在同一轴上的重合时间窗。取所有轴的交集，最后进入的轴决定撞击法线。
function intersectAxis(state: Interval, nx: number, ny: number, negative: number, positive: number) {
  const speed = nx * state.dx + ny * state.dy
  const distance = Math.min(negative, positive)
  if (distance < state.depth && !state.enter) {
    state.depth = distance
    const sign = negative < positive ? -1 : 1
    state.x = sign * nx
    state.y = sign * ny
  }
  if (!speed) {
    if (distance < 0) {
      state.exit = -Infinity
    }
    return
  }
  const enter = speed > 0 ? -negative / speed : positive / speed
  state.exit = Math.min(state.exit, speed > 0 ? positive / speed : -negative / speed)
  if (enter > state.enter) {
    state.enter = enter
    state.depth = 0
    state.x = speed > 0 ? -nx : nx
    state.y = speed > 0 ? -ny : ny
  }
}

/** 共用凸性校验；查询时顺便用每条非零边的法线裁剪接触时间窗。 */
export function scanPolygon(p: Polygon, q?: Polygon, state?: Interval, side = 1) {
  let winding = 0
  for (let i = 0; i < p.length; i++) {
    const [u, v] = p[i]!
    const end = p[(i + 1) % p.length]!
    const dx = end[0] - u
    const dy = end[1] - v
    const length = planarLength(dx, dy)
    if (!Number.isFinite(length)) {
      throw new RangeError('Expected finite polygon vertices')
    }
    if (!length) {
      continue
    }
    const nx = -dy / length
    const ny = dx / length
    let lo = 0
    let hi = 0
    for (const point of p) {
      const d = (point[0] - u) * nx + (point[1] - v) * ny
      lo = Math.min(lo, d)
      hi = Math.max(hi, d)
    }
    const epsilon = 16 * Number.EPSILON * Math.max(length, hi, -lo)
    // 刚体旋转后写回世界坐标会使共线点有舍入误差；仅放宽凸性校验，不扩大碰撞区间。
    const tolerance = epsilon + 4 * Number.EPSILON * (Math.abs(u) + Math.abs(v))
    // 凸边的其余顶点必须都在同侧；仅检查相邻转角会接受自交星形。
    if (lo < -tolerance && hi > tolerance) {
      throw new RangeError('Expected convex polygon')
    }
    const turn = hi > tolerance ? 1 : lo < -tolerance ? -1 : 0
    if (turn && winding && turn !== winding) {
      throw new RangeError('Inconsistent polygon winding')
    }
    winding ||= turn
    if (!q || !state || state.enter > state.exit) {
      continue
    }
    let min = Infinity
    let max = -Infinity
    for (const point of q) {
      const d = (point[0] - u) * nx + (point[1] - v) * ny
      min = Math.min(min, d)
      max = Math.max(max, d)
    }
    // 内含时不能使用投影交集宽度。第二体的边改用反向法线，保持第一体脱离约定。
    const negative = hi - min
    const positive = max - lo
    intersectAxis(
      state,
      nx * side,
      ny * side,
      negative < 0 && negative >= -epsilon ? 0 : negative,
      positive < 0 && positive >= -epsilon ? 0 : positive,
    )
  }
  if (!winding) {
    throw new RangeError('Degenerate polygon')
  }
}

const zero: Point = [0, 0]

function query(a: Polygon, b: Polygon, deltaA: Point, deltaB: Point) {
  const dx = deltaA[0] - deltaB[0]
  const dy = deltaA[1] - deltaB[1]
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    throw new RangeError('Expected finite polygon displacement')
  }
  const state: Interval = { dx, dy, enter: 0, exit: 1, depth: Infinity, x: 0, y: 0 }
  scanPolygon(a, b, state)
  scanPolygon(b, a, state, -1)
  return state
}

function contact(a: Polygon, b: Polygon, { x, y, depth, enter, dx, dy }: Interval, deltaB: Point): PolygonContact2D {
  const first = supportSpan(a, x, y, -1)
  const second = supportSpan(b, x, y, 1)
  const shift = (x * dy - y * dx) * enter
  const t = (Math.max(first.low + shift, second.low) + Math.min(first.high + shift, second.high)) / 2
  return {
    normal: [x, y],
    depth,
    mtv: [x * depth, y * depth],
    point: [x * second.best - y * t + deltaB[0] * enter, y * second.best + x * t + deltaB[1] * enter],
  }
}

/** 世界坐标的凸多边形，顶点按任一绕序排列，可重复首尾点。相切深度为零；凹形或退化输入抛错。 */
export function collideConvex2D(a: Polygon, b: Polygon): PolygonContact2D | null {
  const state = query(a, b, zero, zero)
  return state.enter > state.exit ? null : contact(a, b, state, zero)
}

/**
 * 两凸多边形分别匀速平移 deltaA、deltaB 时的首次接触，返回撞击时的世界坐标。
 * 查询不改变顶点，区间内朝向固定。转动时由调用方分小步更新朝向再扫掠。
 */
export function sweepConvex2D(a: Polygon, b: Polygon, deltaA: Point, deltaB: Point = zero): PolygonSweep2D | null {
  const state = query(a, b, deltaA, deltaB)
  if (state.enter > state.exit) {
    return null
  }
  return { ...contact(a, b, state, deltaB), fraction: state.enter }
}
