import type { Polygon, PolygonContact2D } from './polygon'
import { rotationAxis } from './planar'
import { scanPolygon } from './polygon'

export interface PolygonBody2D {
  /** 随姿态原地更新的世界顶点；x、y 为质心，angle 为相对初始姿态的弧度。 */
  readonly vertices: Polygon
  readonly x: number
  readonly y: number
  readonly angle: number
  readonly mass: number
  /** 均匀薄片绕质心的转动惯量；静态体为 0。 */
  readonly inertia: number
  vx: number
  vy: number
  /** 弧度/秒，正方向为从 +X 转向 +Y。 */
  angularVelocity: number
  /** 平移并绕质心旋转给定弧度；平移扫掠时只传 dx、dy。 */
  move: (dx: number, dy: number, radians?: number) => void
  /** 按当前线速度和角速度积分，不包含外力或碰撞检测。 */
  advance: (seconds: number) => void
}

// 以首顶点为原点分三角形求有向面积、一阶矩和极惯性矩，避免大世界坐标相消。
function moments(vertices: Polygon, mass: number) {
  const [ox, oy] = vertices[0]!
  let area2 = 0
  let cx = 0
  let cy = 0
  let polar = 0
  for (let i = 2; i < vertices.length; i++) {
    const p = vertices[i - 1]!
    const q = vertices[i]!
    const ax = p[0] - ox
    const ay = p[1] - oy
    const bx = q[0] - ox
    const by = q[1] - oy
    const cross = ax * by - ay * bx
    area2 += cross
    cx += cross * (ax + bx)
    cy += cross * (ay + by)
    polar += cross * (ax * ax + ay * ay + ax * bx + ay * by + bx * bx + by * by)
  }
  cx /= 3 * area2
  cy /= 3 * area2
  const inertia = mass * (polar / (6 * area2) - cx * cx - cy * cy)
  if (!Number.isFinite(inertia) || (mass && !(inertia > 0 && Number.isFinite(1 / inertia)))) {
    throw new RangeError('Invalid polygon inertia')
  }
  return { x: ox + cx, y: oy + cy, inertia }
}

function polygonBody(points: Polygon, mass: number, rest: Polygon): PolygonBody2D & { resetPose: () => void }
function polygonBody(points: Polygon, mass: number): PolygonBody2D
function polygonBody(points: Polygon, mass: number, rest?: Polygon): PolygonBody2D {
  if (mass !== 0 && !(mass > 0 && Number.isFinite(mass) && Number.isFinite(1 / mass))) {
    throw new RangeError('Invalid polygon mass')
  }
  scanPolygon(points)
  const center = moments(points, mass)
  let x = center.x
  let y = center.y
  let angle = 0
  const vertices = points.map(([u, v]): [number, number] => [u, v])
  const local = mass ? points.map(([u, v]) => [u - x, v - y] as const) : []
  function move(dx: number, dy: number, radians = 0) {
    if (!Number.isFinite(x + dx) || !Number.isFinite(y + dy) || !Number.isFinite(angle + radians)) {
      throw new RangeError('Invalid polygon motion')
    }
    if (!mass || !(dx || dy || radians)) {
      return
    }
    x += dx
    y += dy
    angle += radians
    // 第一顶点马上由下方循环覆写，临时复用它，避免逐步分配旋转向量。
    rotationAxis(angle, vertices[0]!)
    const [c, s] = vertices[0]!
    for (let i = 0; i < local.length; i++) {
      const [u, v] = local[i]!
      const point = vertices[i]!
      point[0] = x + c * u - s * v
      point[1] = y + s * u + c * v
    }
  }
  const body: PolygonBody2D = {
    vertices,
    mass,
    inertia: center.inertia,
    get x() { return x },
    get y() { return y },
    get angle() { return angle },
    vx: 0,
    vy: 0,
    angularVelocity: 0,
    move,
    advance(seconds) {
      if (!(seconds >= 0 && Number.isFinite(seconds))) {
        throw new RangeError('Invalid polygon step')
      }
      move(body.vx * seconds, body.vy * seconds, body.angularVelocity * seconds)
    },
  }
  if (rest) {
    return Object.assign(body, {
      resetPose() {
        x = center.x
        y = center.y
        angle = 0
        for (let i = 0; i < rest.length; i++) {
          const p = vertices[i]!
          p[0] = rest[i]![0]
          p[1] = rest[i]![1]
        }
      },
    })
  }
  return body
}

/** 用世界顶点创建独立凸多边形薄片；质量为 0 时固定不动，不响应冲量。 */
export function createPolygonBody2D(points: Polygon, mass = 1): PolygonBody2D {
  return polygonBody(points, mass)
}

/** 仅世界中的母体保存原始世界顶点，避免重新合成坐标时的尾数误差改变相切结果。 */
export function createRestorablePolygon2D(points: Polygon, mass = 1) {
  const rest = mass ? points.map(([u, v]) => [u, v] as const) : []
  return polygonBody(points, mass, rest)
}

/**
 * 两体须先移动到接触时刻，顺序与查询一致。按逆质量分配穿透修正，再按接触点
 * 相对速度施加法向冲量和库仑摩擦。恢复系数取 [0, 1]，摩擦系数非负。
 * 返回法向冲量大小；已分离或两体均静止固定时返回 0。剩余时间由调用方推进。
 */
export function resolvePolygonContact2D(a: PolygonBody2D, b: PolygonBody2D, contact: PolygonContact2D, restitution = 0, friction = 0): number {
  if (!(restitution >= 0 && restitution <= 1 && friction >= 0 && Number.isFinite(friction))) {
    throw new RangeError('Invalid polygon material')
  }
  const ma = a.mass ? 1 / a.mass : 0
  const mb = b.mass ? 1 / b.mass : 0
  const inverseMass = ma + mb
  if (!inverseMass) {
    return 0
  }
  const ia = ma ? 1 / a.inertia : 0
  const ib = mb ? 1 / b.inertia : 0
  const { normal: [nx, ny], point: [px, py], mtv: [dx, dy] } = contact
  // 查询点位于第二体表面；第一体的接触点要先撤销查询约定的整段 mtv。
  const ax = px - dx - a.x
  const ay = py - dy - a.y
  const bx = px - b.x
  const by = py - b.y
  const vx = (ma ? a.vx - a.angularVelocity * ay : 0) - (mb ? b.vx - b.angularVelocity * by : 0)
  const vy = (ma ? a.vy + a.angularVelocity * ax : 0) - (mb ? b.vy + b.angularVelocity * bx : 0)
  const speed = nx * vx + ny * vy
  if (!Number.isFinite(speed)) {
    throw new RangeError('Invalid polygon contact velocity')
  }
  if (contact.depth) {
    a.move(dx * (ma / inverseMass), dy * (ma / inverseMass))
    b.move(-dx * (mb / inverseMass), -dy * (mb / inverseMass))
  }
  if (speed >= 0) {
    return 0
  }
  const an = ax * ny - ay * nx
  const bn = bx * ny - by * nx
  const normal = -(1 + restitution) * speed / (inverseMass + ia * an * an + ib * bn * bn)
  let tangent = 0
  if (friction) {
    const at = ax * nx + ay * ny
    const bt = bx * nx + by * ny
    // 法向冲量已改变角速度；用更新后的切向速度求停止滑动所需冲量。
    const slip = nx * vy - ny * vx + normal * (ia * an * at + ib * bn * bt)
    const stop = -slip / (inverseMass + ia * at * at + ib * bt * bt)
    tangent = Math.max(-friction * normal, Math.min(friction * normal, stop))
  }
  const jx = normal * nx - tangent * ny
  const jy = normal * ny + tangent * nx
  if (ma) {
    a.vx += ma * jx
    a.vy += ma * jy
    a.angularVelocity += ia * (ax * jy - ay * jx)
  }
  if (mb) {
    b.vx -= mb * jx
    b.vy -= mb * jy
    b.angularVelocity -= ib * (bx * jy - by * jx)
  }
  return normal
}
