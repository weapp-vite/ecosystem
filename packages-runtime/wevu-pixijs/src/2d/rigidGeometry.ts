import type { Manifold, Rigid } from './rigidTypes'

function clamp(value: number, limit: number) {
  return Math.max(-limit, Math.min(limit, value))
}

function circles(a: Rigid, b: Rigid, hit: Manifold) {
  const x = b.x - a.x
  const y = b.y - a.y
  const radius = (a.width + b.width) / 2
  const squared = x * x + y * y
  if (squared > radius * radius) {
    return false
  }
  const distance = Math.sqrt(squared)
  hit.nx = distance ? x / distance : 1
  hit.ny = distance ? y / distance : 0
  hit.depth = radius - distance
  const offset = (a.width - hit.depth) / 2
  hit.x = a.x + offset * hit.nx
  hit.y = a.y + offset * hit.ny
  return true
}

function boxCircle(box: Rigid, circle: Rigid, sign: number, hit: Manifold) {
  const dx = circle.x - box.x
  const dy = circle.y - box.y
  const x = dx * box.cos + dy * box.sin
  const y = dy * box.cos - dx * box.sin
  const w = box.width / 2
  const h = box.height / 2
  const radius = circle.width / 2
  let nx = x - clamp(x, w)
  let ny = y - clamp(y, h)
  const squared = nx * nx + ny * ny
  const tolerance = Number.EPSILON * (Math.abs(x) + Math.abs(y) + radius) * 2
  if (squared > (radius + tolerance) * (radius + tolerance)) {
    return false
  }
  if (squared > 0) {
    const distance = Math.sqrt(squared)
    nx /= distance
    ny /= distance
    hit.depth = Math.max(0, radius - distance)
  }
  else if (w - Math.abs(x) < h - Math.abs(y)) {
    nx = x < 0 ? -1 : 1
    hit.depth = radius + w - Math.abs(x)
  }
  else {
    ny = y < 0 ? -1 : 1
    hit.depth = radius + h - Math.abs(y)
  }
  hit.nx = sign * (nx * box.cos - ny * box.sin)
  hit.ny = sign * (ny * box.cos + nx * box.sin)
  const offset = sign * (hit.depth / 2 - radius)
  hit.x = circle.x + offset * hit.nx
  hit.y = circle.y + offset * hit.ny
  return true
}

/** 把入射顶点裁到参考面上；平行时取重叠区间中点，存在相对转动时取先压入的一端。 */
export function boxTangent(incident: Rigid, u: number, v: number, center: number, limit: number, spin = 0) {
  if (Math.min(Math.abs(u), Math.abs(v)) < 1e-12) {
    const half = (Math.abs(u) > Math.abs(v) ? incident.height : incident.width) / 2
    const low = Math.max(-limit, center - half)
    const high = Math.min(limit, center + half)
    return spin > 0 ? high : spin < 0 ? low : (low + high) / 2
  }
  return clamp(center + (Math.sign(u) * v * incident.width - Math.sign(v) * u * incident.height) / 2, limit)
}

/** 离散及扫掠碰撞共用接触点；扫掠时根据命中法线确定参考面。 */
export function boxContact(a: Rigid, b: Rigid, hit: Manifold, time: number, best = -1): void {
  if (best < 0) {
    const ax = Math.abs(hit.nx * a.cos + hit.ny * a.sin)
    const ay = Math.abs(hit.ny * a.cos - hit.nx * a.sin)
    const bx = Math.abs(hit.nx * b.cos + hit.ny * b.sin)
    const by = Math.abs(hit.ny * b.cos - hit.nx * b.sin)
    if (Math.max(ax, ay) >= Math.max(bx, by)) {
      best = ax > ay ? 0 : 1
    }
    else {
      best = bx > by ? 2 : 3
    }
  }
  const ref = best < 2 ? a : b
  const incident = best < 2 ? b : a
  const nx = best < 2 ? hit.nx : -hit.nx
  const ny = best < 2 ? hit.ny : -hit.ny
  const limit = (best % 2 ? ref.width : ref.height) / 2
  const offset = ((best % 2 ? ref.height : ref.width) - hit.depth) / 2
  const x = ref.x + ref.vx * time
  const y = ref.y + ref.vy * time
  const center = (incident.y + incident.vy * time - y) * nx - (incident.x + incident.vx * time - x) * ny
  const u = nx * incident.cos + ny * incident.sin
  const v = ny * incident.cos - nx * incident.sin
  const tangent = boxTangent(incident, u, v, center, limit)
  hit.x = x + nx * offset - ny * tangent
  hit.y = y + ny * offset + nx * tangent
}

/** 同一对矩形的相对投影系数在四条分离轴上复用，世界轴直接读取朝向缓存。 */
export function boxSpan(face: Rigid, other: Rigid, vertical: number, cos: number, sin: number) {
  if (!face.sin) {
    return vertical ? face.height + 2 * other.halfY : face.width + 2 * other.halfX
  }
  return vertical
    ? face.height + other.width * sin + other.height * cos
    : face.width + other.width * cos + other.height * sin
}

function boxes(a: Rigid, b: Rigid, hit: Manifold) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const cos = Math.abs(a.cos * b.cos + a.sin * b.sin)
  const sin = Math.abs(a.cos * b.sin - a.sin * b.cos)
  // 同向矩形只需两条不同的分离轴。
  const axes = sin === 0 && cos === 1 ? 2 : 4
  let best = 0
  hit.depth = Infinity
  for (let i = 0; i < axes; i++) {
    const face = i < 2 ? a : b
    const other = i < 2 ? b : a
    const vertical = i % 2
    const nx = vertical ? -face.sin : face.cos
    const ny = vertical ? face.cos : face.sin
    const distance = dx * nx + dy * ny
    const span = boxSpan(face, other, vertical, cos, sin)
    const depth = span / 2 - Math.abs(distance)
    if (depth < -Number.EPSILON * span * 2) {
      return false
    }
    if (depth < hit.depth) {
      best = i
      hit.depth = Math.max(0, depth)
      hit.nx = distance < 0 ? -nx : nx
      hit.ny = distance < 0 ? -ny : ny
    }
  }

  boxContact(a, b, hit, 0, best)
  return true
}

/** 相切也算接触，法线从 a 指向 b。 */
export function collide(a: Rigid, b: Rigid, hit: Manifold): boolean {
  if (a.shape === 'circle') {
    return b.shape === 'circle' ? circles(a, b, hit) : boxCircle(b, a, -1, hit)
  }
  return b.shape === 'circle' ? boxCircle(a, b, 1, hit) : boxes(a, b, hit)
}

/** 在接触点沿单位轴施加冲量，力臂取相对于质心的叉积。 */
function impulse(a: Rigid, b: Rigid, nx: number, ny: number, ra: number, rb: number, magnitude: number) {
  a.vx -= nx * magnitude * a.inverse
  a.vy -= ny * magnitude * a.inverse
  a.angularVelocity -= ra * magnitude * a.inertiaInverse
  b.vx += nx * magnitude * b.inverse
  b.vy += ny * magnitude * b.inverse
  b.angularVelocity += rb * magnitude * b.inertiaInverse
}

// 速度约束使用修正前的力臂。分离中的物体不施加冲量，但仍须修正穿透。
function solveVelocity(a: Rigid, b: Rigid, hit: Manifold, inverse: number, threshold: number) {
  const { nx, ny } = hit
  const ax = hit.x - a.x
  const ay = hit.y - a.y
  const bx = hit.x - b.x
  const by = hit.y - b.y
  const ra = ax * ny - ay * nx
  const rb = bx * ny - by * nx
  const speed = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny + rb * b.angularVelocity - ra * a.angularVelocity
  if (speed >= 0) {
    return false
  }
  const bounce = -speed < threshold ? 0 : Math.max(a.restitution, b.restitution)
  const normal = -(1 + bounce) * speed / (inverse + ra * ra * a.inertiaInverse + rb * rb * b.inertiaInverse)
  impulse(a, b, nx, ny, ra, rb, normal)
  if (a.friction && b.friction) {
    const ta = ax * nx + ay * ny
    const tb = bx * nx + by * ny
    const slip = (b.vy - a.vy) * nx - (b.vx - a.vx) * ny + tb * b.angularVelocity - ta * a.angularVelocity
    const tangent = -slip / (inverse + ta * ta * a.inertiaInverse + tb * tb * b.inertiaInverse)
    impulse(a, b, -ny, nx, ta, tb, clamp(tangent, normal * Math.sqrt(a.friction * b.friction)))
  }
  return true
}

export function resolveContact(a: Rigid, b: Rigid, hit: Manifold, threshold: number): boolean {
  const inverse = a.inverse + b.inverse
  // 调用方已排除传感器与双静态体；位置和速度约束独立判定。
  const impulseApplied = solveVelocity(a, b, hit, inverse, threshold)
  const { nx, ny, depth } = hit
  if (depth > 0) {
    const correction = depth / inverse
    a.x -= nx * correction * a.inverse
    a.y -= ny * correction * a.inverse
    b.x += nx * correction * b.inverse
    b.y += ny * correction * b.inverse
  }
  return impulseApplied || depth > 0
}

function rayBox(b: Rigid, x: number, y: number, dx: number, dy: number, hit: Manifold) {
  let entry = -Infinity
  let exit = 1
  let nearest = Infinity
  for (let i = 0; i < 2; i++) {
    const nx = i ? -b.sin : b.cos
    const ny = i ? b.cos : b.sin
    const half = (i ? b.height : b.width) / 2
    const origin = x * nx + y * ny
    const delta = dx * nx + dy * ny
    const gap = half - Math.abs(origin)
    if (entry <= 0 && gap < nearest) {
      nearest = gap
      hit.nx = origin < 0 ? -nx : nx
      hit.ny = origin < 0 ? -ny : ny
    }
    if (!delta) {
      if (gap < 0) {
        return Infinity
      }
      continue
    }
    const edge = delta > 0 ? -half : half
    const near = (edge - origin) / delta
    if (near > entry) {
      entry = near
      if (entry > 0) {
        hit.nx = delta > 0 ? -nx : nx
        hit.ny = delta > 0 ? -ny : ny
      }
    }
    exit = Math.min(exit, (-edge - origin) / delta)
    if (exit < Math.max(entry, 0)) {
      return Infinity
    }
  }
  return Math.max(0, entry)
}

/** 用整条线段的位移参数化，内部起点返回零和最近边界的外法线。 */
export function rayBody(b: Rigid, x: number, y: number, dx: number, dy: number, hit: Manifold): number {
  const ox = x - b.x
  const oy = y - b.y
  if (b.shape === 'box') {
    return rayBox(b, ox, oy, dx, dy, hit)
  }
  const radius = b.width / 2
  const c = ox * ox + oy * oy - radius * radius
  let fraction = 0
  if (c > 0) {
    const dot = ox * dx + oy * dy
    if (dot >= 0) {
      return Infinity
    }
    const cross = ox * dy - oy * dx
    const discriminant = radius * radius * (dx * dx + dy * dy) - cross * cross
    if (discriminant < 0) {
      return Infinity
    }
    fraction = c / (Math.sqrt(discriminant) - dot)
    if (fraction > 1) {
      return Infinity
    }
  }
  const nx = ox + dx * fraction
  const ny = oy + dy * fraction
  const length = Math.sqrt(nx * nx + ny * ny)
  hit.nx = length ? nx / length : 1
  hit.ny = length ? ny / length : 0
  return fraction
}
