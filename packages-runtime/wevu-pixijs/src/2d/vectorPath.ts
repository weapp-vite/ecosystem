import type { CanvasPath2D } from '../canvas'

/** 可共享的局部矢量路径。修改后版本递增；addPath 复制另一条记录路径的当前轮廓。 */
export interface VectorPath2D extends CanvasPath2D {
  readonly version: number
  /** 将路径追加到当前 Canvas 路径；不清空也不绘制。 */
  replay: (context: CanvasRenderingContext2D) => void
  /** 清空所有子路径，保留路径对象，便于更新已有节点。 */
  clear: () => void
}

const tau = Math.PI * 2
export const pointLimit = 4096

export function checkPoint(x: number, y: number) {
  // 留出控制点相减、描边偏移与 WebGL float32 转换的余量。
  if (!(Math.abs(x) <= 1e30 && Math.abs(y) <= 1e30)) {
    throw new RangeError('Invalid vector coordinates')
  }
}

// 弦高不超过 1/8 局部像素，小圆仍保留至少八条边。
export function arcSteps(radius: number, angle: number) {
  return Math.ceil(Math.abs(angle) * Math.max(Math.sqrt(radius), 4 / Math.PI))
}

interface Contour {
  points: number[]
  closed: boolean
}

export class RecordedPath implements VectorPath2D {
  readonly contours: Contour[] = []
  private size = 0
  private revision = 0

  get version() {
    return this.revision
  }

  private get last() {
    return this.contours[this.contours.length - 1]
  }

  private reserve(extra: number) {
    if (!(this.size + extra <= pointLimit)) {
      throw new RangeError('Vector path exceeds point limit')
    }
  }

  replay(context: CanvasRenderingContext2D) {
    for (const { points, closed } of this.contours) {
      context.moveTo(points[0]!, points[1]!)
      for (let i = 2; i < points.length; i += 2) {
        context.lineTo(points[i]!, points[i + 1]!)
      }
      if (closed) {
        context.closePath()
      }
    }
  }

  clear() {
    this.contours.length = this.size = 0
    this.revision++
  }

  addPath(path: CanvasPath2D) {
    if (!(path instanceof RecordedPath)) {
      throw new TypeError('Cannot read a native Path2D')
    }
    this.reserve(path.size)
    const count = path.contours.length
    for (let i = 0; i < count; i++) {
      const { points, closed } = path.contours[i]!
      this.contours.push({ points: points.slice(), closed })
    }
    this.size += path.size
    this.revision++
  }

  moveTo(x: number, y: number) {
    checkPoint(x, y)
    this.reserve(1)
    this.contours.push({ points: [x, y], closed: false })
    this.size++
    this.revision++
  }

  closePath() {
    if (this.last && !this.last.closed) {
      this.last.closed = true
      this.revision++
    }
  }

  // closePath 后继续绘制时，从闭合轮廓的起点另开一条路径。
  private open(x: number, y: number, extra: number) {
    const last = this.last
    this.reserve(extra + (!last || last.closed ? 1 : 0))
    if (!last) {
      this.moveTo(x, y)
    }
    else if (last.closed) {
      this.moveTo(last.points[0]!, last.points[1]!)
    }
    else {
      this.revision++
    }
    return this.last!.points
  }

  private append(points: number[], x: number, y: number) {
    const n = points.length
    if (points[n - 2] !== x || points[n - 1] !== y) {
      points.push(x, y)
      this.size++
    }
  }

  lineTo(x: number, y: number) {
    checkPoint(x, y)
    this.append(this.open(x, y, 1), x, y)
  }

  rect(x: number, y: number, width: number, height: number) {
    checkPoint(x, y)
    checkPoint(x + width, y + height)
    this.reserve(4)
    this.contours.push({ points: [x, y, x + width, y, x + width, y + height, x, y + height], closed: true })
    this.size += 4
    this.revision++
  }

  quadraticCurveTo(cx: number, cy: number, x: number, y: number) {
    checkPoint(cx, cy)
    checkPoint(x, y)
    const last = this.last
    const i = last?.closed ? 0 : (last?.points.length ?? 0) - 2
    const x0 = last?.points[i] ?? cx
    const y0 = last?.points[i + 1] ?? cy
    // 二阶导数上界 M，等参分段的弦误差至多 M / (8 * steps²)。
    const steps = Math.max(1, Math.ceil(Math.sqrt(2 * Math.hypot(x0 - 2 * cx + x, y0 - 2 * cy + y))))
    const points = this.open(cx, cy, steps)
    for (let j = 1; j <= steps; j++) {
      const t = j / steps
      const s = 1 - t
      this.append(points, s * s * x0 + 2 * s * t * cx + t * t * x, s * s * y0 + 2 * s * t * cy + t * t * y)
    }
  }

  bezierCurveTo(ax: number, ay: number, bx: number, by: number, x: number, y: number) {
    checkPoint(ax, ay)
    checkPoint(bx, by)
    checkPoint(x, y)
    const last = this.last
    const i = last?.closed ? 0 : (last?.points.length ?? 0) - 2
    const x0 = last?.points[i] ?? ax
    const y0 = last?.points[i + 1] ?? ay
    const a = Math.hypot(x0 - 2 * ax + bx, y0 - 2 * ay + by)
    const b = Math.hypot(ax - 2 * bx + x, ay - 2 * by + y)
    const steps = Math.max(1, Math.ceil(Math.sqrt(6 * Math.max(a, b))))
    const points = this.open(ax, ay, steps)
    for (let j = 1; j <= steps; j++) {
      const t = j / steps
      const s = 1 - t
      const u = s * s * s
      const v = 3 * s * s * t
      const w = 3 * s * t * t
      const z = t * t * t
      this.append(points, u * x0 + v * ax + w * bx + z * x, u * y0 + v * ay + w * by + z * y)
    }
  }

  arc(x: number, y: number, radius: number, start: number, end: number, counterclockwise = false) {
    this.ellipse(x, y, radius, radius, 0, start, end, counterclockwise)
  }

  ellipse(x: number, y: number, rx: number, ry: number, rotation: number, start: number, end: number, counterclockwise = false) {
    const radius = Math.max(rx, ry)
    checkPoint(Math.abs(x) + radius, Math.abs(y) + radius)
    if (rx < 0 || ry < 0 || !Number.isFinite(rotation) || !Number.isFinite(end - start)) {
      throw new RangeError('Invalid vector arc')
    }
    const dir = counterclockwise ? -1 : 1
    const span = (end - start) * dir
    const sweep = dir * (span >= tau ? tau : span < 0 ? (span % tau + tau) % tau : span)
    const steps = arcSteps(radius, sweep)
    const c = Math.cos(rotation)
    const s = Math.sin(rotation)
    start %= tau
    const x0 = x + rx * Math.cos(start) * c - ry * Math.sin(start) * s
    const y0 = y + rx * Math.cos(start) * s + ry * Math.sin(start) * c
    const points = this.open(x0, y0, steps + 1)
    this.append(points, x0, y0)
    for (let j = 1; j <= steps; j++) {
      if (j === steps && Math.abs(sweep) === tau) {
        this.append(points, x0, y0)
        break
      }
      const angle = start + sweep * j / steps
      const u = rx * Math.cos(angle)
      const v = ry * Math.sin(angle)
      this.append(points, x + u * c - v * s, y + u * s + v * c)
    }
  }

  arcTo(x: number, y: number, x2: number, y2: number, radius: number) {
    checkPoint(x, y)
    checkPoint(x2, y2)
    if (!(radius >= 0 && Number.isFinite(radius))) {
      throw new RangeError('Invalid vector arc radius')
    }
    const last = this.last
    if (!last) {
      this.moveTo(x, y)
      return
    }
    const i = last.closed ? 0 : last.points.length - 2
    const dx = last.points[i]! - x
    const dy = last.points[i + 1]! - y
    const a = Math.hypot(dx, dy)
    const b = Math.hypot(x2 - x, y2 - y)
    if (!radius || !a || !b || dx * (y2 - y) === dy * (x2 - x)) {
      this.lineTo(x, y)
      return
    }
    const ux = dx / a
    const uy = dy / a
    const vx = (x2 - x) / b
    const vy = (y2 - y) / b
    const cross = ux * vy - uy * vx
    const dot = ux * vx + uy * vy
    const distance = radius * (dot < 0 ? Math.abs(cross) / (1 - dot) : (1 + dot) / Math.abs(cross))
    const ax = x + distance * ux
    const ay = y + distance * uy
    const bx = x + distance * vx
    const by = y + distance * vy
    const r = Math.sign(cross) * radius
    const cx = ax - uy * r
    const cy = ay + ux * r
    checkPoint(Math.abs(cx) + radius, Math.abs(cy) + radius)
    const start = Math.atan2(-ux * r, uy * r)
    const angle = Math.atan2(-cross, -dot)
    const steps = arcSteps(radius, angle)
    const points = this.open(ax, ay, steps + 1)
    this.append(points, ax, ay)
    for (let j = 1; j < steps; j++) {
      const t = start + angle * j / steps
      this.append(points, cx + radius * Math.cos(t), cy + radius * Math.sin(t))
    }
    this.append(points, bx, by)
  }
}
