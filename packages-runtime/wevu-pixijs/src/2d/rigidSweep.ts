import type { Manifold, Rigid } from './rigidTypes'
import { boxContact, boxSpan } from './rigidGeometry'

// 求射线进入圆的较小根。用叉积计算判别式，避免远距离投射时减去两个接近的大数。
function circleTime(x: number, y: number, vx: number, vy: number, radius: number) {
  const approach = -(x * vx + y * vy)
  if (approach <= 0) {
    return Infinity
  }
  const gap = x * x + y * y - radius * radius
  const cross = x * vy - y * vx
  const discriminant = radius * radius * (vx * vx + vy * vy) - cross * cross
  if (gap < 0 || discriminant <= 0) {
    return Infinity
  }
  return gap / (approach + Math.sqrt(discriminant))
}

function circleBox(circle: Rigid, box: Rigid, dt: number, hit: Manifold, sign: number) {
  const { cos, sin } = box
  const dx = circle.x - box.x
  const dy = circle.y - box.y
  const dvx = circle.vx - box.vx
  const dvy = circle.vy - box.vy
  const x = dx * cos + dy * sin
  const y = dy * cos - dx * sin
  const vx = dvx * cos + dvy * sin
  const vy = dvy * cos - dvx * sin
  const w = box.width / 2
  const h = box.height / 2
  const r = circle.width / 2

  // 先求扩张矩形的入射面。若入口在圆角区域，只可能从该角的圆弧进入。
  const tx = vx === 0 ? -Infinity : (-Math.sign(vx) * (w + r) - x) / vx
  const ty = vy === 0 ? -Infinity : (-Math.sign(vy) * (h + r) - y) / vy
  let t = Math.max(tx, ty)
  if (t > dt) {
    return Infinity
  }
  const entry = Math.max(0, t)
  const px = x + vx * entry
  const py = y + vy * entry
  if ((Math.abs(px) >= w + r && px * vx >= 0) || (Math.abs(py) >= h + r && py * vy >= 0)) {
    return Infinity
  }
  let nx = 0
  let ny = 0
  if (Math.abs(px) > w && Math.abs(py) > h) {
    const cx = x - Math.sign(px) * w
    const cy = y - Math.sign(py) * h
    t = circleTime(cx, cy, vx, vy, r)
    if (t > dt) {
      return Infinity
    }
    nx = -(cx + vx * t) / r
    ny = -(cy + vy * t) / r
  }
  else if (t < 0) {
    return Infinity
  }
  else if (tx > ty) {
    nx = Math.sign(vx)
  }
  else {
    ny = Math.sign(vy)
  }
  const worldX = nx * cos - ny * sin
  const worldY = nx * sin + ny * cos
  hit.nx = sign * worldX
  hit.ny = sign * worldY
  hit.x = circle.x + circle.vx * t + worldX * r
  hit.y = circle.y + circle.vy * t + worldY * r
  hit.depth = 0
  return Math.max(0, t)
}

function boxes(a: Rigid, b: Rigid, dt: number, hit: Manifold) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const vx = b.vx - a.vx
  const vy = b.vy - a.vy
  let enter = -Infinity
  let exit = Infinity
  let nx = 0
  let ny = 0
  const cos = Math.abs(a.cos * b.cos + a.sin * b.sin)
  const sin = Math.abs(a.cos * b.sin - a.sin * b.cos)
  // 四条分离轴上的投影重叠时间取交集，最后进入的轴决定法向。
  for (let i = 0; i < 4; i++) {
    const box = i < 2 ? a : b
    const x = i % 2 ? -box.sin : box.cos
    const y = i % 2 ? box.cos : box.sin
    const distance = dx * x + dy * y
    const speed = vx * x + vy * y
    const other = i < 2 ? b : a
    const radius = boxSpan(box, other, i % 2, cos, sin) / 2
    if (speed === 0) {
      if (Math.abs(distance) >= radius) {
        return Infinity
      }
      continue
    }
    const side = -Math.sign(speed)
    const start = (side * radius - distance) / speed
    if (start > enter) {
      enter = start
      nx = side * x
      ny = side * y
    }
    exit = Math.min(exit, (-side * radius - distance) / speed)
    if (enter > dt || exit <= Math.max(enter, 0)) {
      return Infinity
    }
  }
  if (enter < 0) {
    return Infinity
  }
  hit.nx = nx
  hit.ny = ny
  hit.depth = 0
  boxContact(a, b, hit, enter)
  return Math.max(0, enter)
}

/** 在本子步冻结朝向，返回首次相向接触的秒数。初始穿透留给离散求解器。 */
export function sweep(a: Rigid, b: Rigid, dt: number, hit: Manifold): number {
  if (a.shape === 'box') {
    return b.shape === 'box' ? boxes(a, b, dt, hit) : circleBox(b, a, dt, hit, -1)
  }
  if (b.shape === 'box') {
    return circleBox(a, b, dt, hit, 1)
  }
  const x = b.x - a.x
  const y = b.y - a.y
  const vx = b.vx - a.vx
  const vy = b.vy - a.vy
  const radius = (a.width + b.width) / 2
  const t = circleTime(x, y, vx, vy, radius)
  if (t > dt) {
    return Infinity
  }
  hit.nx = (x + vx * t) / radius
  hit.ny = (y + vy * t) / radius
  hit.x = a.x + a.vx * t + hit.nx * a.width / 2
  hit.y = a.y + a.vy * t + hit.ny * a.width / 2
  hit.depth = 0
  return t
}
