import type { Manifold, Rigid } from './rigidTypes'
import { boxTangent } from './rigidGeometry'
import { sweep } from './rigidSweep'

// 距离的二阶导数绝对值不超过 acceleration；取下界抛物线首次到零的正根。
// 已接触但正在分离时取第二个根，不能把离开的物体反复挡在零时刻。
function safeTime(gap: number, speed: number, acceleration: number) {
  const root = Math.sqrt(speed * speed + 2 * acceleration * gap)
  return speed > 0 ? (root + speed) / acceleration : 2 * gap / (root - speed)
}

// a 是矩形。先把时间裁剪到外接圆重叠区间，此后质心间距的上界为 radius。
function cast(a: Rigid, b: Rigid, dt: number, hit: Manifold) {
  const circle = b.shape === 'circle'
  const ra = Math.hypot(a.width, a.height) / 2
  const rb = circle ? b.width / 2 : Math.hypot(b.width, b.height) / 2
  const radius = ra + rb
  const dx = b.x - a.x
  const dy = b.y - a.y
  const vx = b.vx - a.vx
  const vy = b.vy - a.vy
  const linear = Math.hypot(vx, vy)
  let t = 0
  if (linear) {
    const along = -(dx * vx + dy * vy) / linear
    const across = (dx * vy - dy * vx) / linear
    if (Math.abs(across) > radius) {
      return Infinity
    }
    const chord = Math.sqrt(radius * radius - across * across)
    t = Math.max(0, (along - chord) / linear)
    dt = Math.min(dt, (along + chord) / linear)
  }
  else if (dx * dx + dy * dy > radius * radius) {
    return Infinity
  }

  const tolerance = radius * 1e-12
  const spin = circle ? 0 : b.angularVelocity - a.angularVelocity
  const speedTolerance = (linear + Math.abs(a.angularVelocity) * ra + (circle ? 0 : Math.abs(b.angularVelocity) * rb)) * 1e-12
  // 每次只越过当前分离轴能证明无碰撞的区间；重新选轴可跨过面、角切换。
  for (let iteration = 0; iteration < 128 && t <= dt; iteration++) {
    const x = dx + vx * t
    const y = dy + vy * t
    const angleA = a.angle + a.angularVelocity * t
    const ca = Math.cos(angleA)
    const sa = Math.sin(angleA)
    const angleB = b.angle + b.angularVelocity * t
    const cb = circle ? 1 : Math.cos(angleB)
    const sb = circle ? 0 : Math.sin(angleB)
    let nx = 0
    let ny = 0
    let gap = -Infinity
    let best = 0
    if (circle) {
      const u = x * ca + y * sa
      const v = y * ca - x * sa
      const px = Math.sign(u) * Math.max(0, Math.abs(u) - a.width / 2)
      const py = Math.sign(v) * Math.max(0, Math.abs(v) - a.height / 2)
      const length = Math.hypot(px, py)
      if (!length) {
        return Infinity
      }
      nx = (px * ca - py * sa) / length
      ny = (py * ca + px * sa) / length
      gap = length - rb
    }
    else {
      const cos = Math.abs(ca * cb + sa * sb)
      const sin = Math.abs(ca * sb - sa * cb)
      for (let i = 0; i < 4; i++) {
        const face = i < 2 ? a : b
        const other = i < 2 ? b : a
        const c = i < 2 ? ca : cb
        const s = i < 2 ? sa : sb
        const ax = i % 2 ? -s : c
        const ay = i % 2 ? c : s
        const projection = x * ax + y * ay
        const span = i % 2
          ? face.height + other.width * sin + other.height * cos
          : face.width + other.width * cos + other.height * sin
        const distance = Math.abs(projection) - span / 2
        if (distance > gap) {
          gap = distance
          best = i
          nx = projection < 0 ? -ax : ax
          ny = projection < 0 ? -ay : ay
        }
      }
    }
    if (!t && gap < -tolerance) {
      return Infinity
    }

    // 在参考面随动坐标系内，质心投影的导数包含法线转动；另一矩形的
    // 四个顶点还绕其质心以相对角速度转动，分别求界以免漏掉换角。
    const ref = best < 2 ? a : b
    const other = best < 2 ? b : a
    const omega = ref.angularVelocity
    const rate = vx * nx + vy * ny + omega * (nx * y - ny * x)
    const bound = Math.abs(omega) * (2 * linear + Math.abs(omega) * radius) + spin * spin * (best < 2 ? rb : ra)
    const c = best < 2 ? cb : ca
    const s = best < 2 ? sb : sa
    const u = nx * c + ny * s
    const v = ny * c - nx * s
    const relative = best < 2 ? spin : -spin
    if (gap <= tolerance) {
      const depth = Math.max(0, -gap)
      let speed = rate
      if (circle) {
        hit.x = b.x + b.vx * t - nx * (rb - depth / 2)
        hit.y = b.y + b.vy * t - ny * (rb - depth / 2)
      }
      else {
        const center = nx * y - ny * x
        const limit = (best % 2 ? ref.width : ref.height) / 2
        const tangent = boxTangent(other, u, v, center, limit, relative)
        speed -= relative * (tangent - center)
        const offset = ((best % 2 ? ref.height : ref.width) - depth) / 2
        const side = best < 2 ? 1 : -1
        hit.x = ref.x + ref.vx * t + side * (nx * offset - ny * tangent)
        hit.y = ref.y + ref.vy * t + side * (ny * offset + nx * tangent)
      }
      // 相切时距离虽已进入舍入带，法向速度却还没减到零。只有曲率
      // 足以在带内反向时才跨过这段误差带，再以真实穿入或分离作判定。
      if (t && depth <= tolerance && speed < -speedTolerance) {
        const curvature = circle ? bound + (linear + Math.abs(omega) * radius) ** 2 / rb : bound
        if (speed * speed <= 4 * curvature * tolerance) {
          t += Math.sqrt(2 * tolerance / curvature)
          continue
        }
      }
      if (speed < -speedTolerance || depth > tolerance) {
        hit.nx = nx
        hit.ny = ny
        hit.depth = depth
        return t
      }
      // 非弹性冲量可能只消掉瞬时法向速度，下一刻旋转仍会压入。
      // 在持续接触段按角度及最薄尺寸限制修正间隔，避免零时刻冲量耗尽整步。
      if (speed <= speedTolerance && !t && dt) {
        const thickness = Math.min(a.width, a.height, b.width, b.height)
        t = Math.min(dt, 0.125 / Math.max(Math.abs(omega), Math.abs(relative)), Math.sqrt(thickness / (2 * bound)))
        continue
      }
    }
    if (circle) {
      t += safeTime(Math.max(gap, tolerance), rate, bound)
      continue
    }
    const half = (Math.abs(u) * other.width + Math.abs(v) * other.height) / 2
    let advance = Infinity
    for (let i = 0; i < 4; i++) {
      const px = (i & 1 ? 1 : -1) * other.width / 2
      const py = (i & 2 ? 1 : -1) * other.height / 2
      const distance = gap + half - (px * u + py * v)
      const speed = rate - relative * (px * v - py * u)
      advance = Math.min(advance, safeTime(Math.max(distance, tolerance), speed, bound))
    }
    t += advance
  }
  return Infinity
}

/** 传给刚体世界的 rotatingCcd 选项，按相对平移和转动求子弹的首次碰撞时间（秒）。 */
export function rotatingCcd2D(a: Rigid, b: Rigid, dt: number, hit: Manifold): number {
  if (!(a.shape === 'box' && a.angularVelocity) && !(b.shape === 'box' && b.angularVelocity)) {
    return sweep(a, b, dt, hit)
  }
  if (a.shape === 'box') {
    return cast(a, b, dt, hit)
  }
  const t = cast(b, a, dt, hit)
  hit.nx = -hit.nx
  hit.ny = -hit.ny
  return t
}
