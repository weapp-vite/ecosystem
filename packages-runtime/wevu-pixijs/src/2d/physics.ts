import type { FixedStepOptions } from '../gameFixedStep'
import { createElapsedTimeReader } from '../animationClock'
import { createFixedStep } from '../gameFixedStep'

/** 位置是形状中心，速度按每秒计。质量为 0 的物体固定不动。 */
export type PhysicsBodyOptions = {
  x: number
  y: number
  vx?: number
  vy?: number
  mass?: number
  /** 恢复系数，0 到 1，接触时取较大值。 */
  restitution?: number
  /** 库仑摩擦系数，接触时取几何平均。 */
  friction?: number
} & (
  | { shape: 'circle', radius: number }
  | { shape: 'box', width: number, height: number }
)

export interface PhysicsBody2D {
  readonly shape: 'circle' | 'box'
  readonly x: number
  readonly y: number
  readonly vx: number
  readonly vy: number
  readonly mass: number
  readonly width: number
  readonly height: number
}

export interface PhysicsWorldOptions extends FixedStepOptions {
  gravityX?: number
  gravityY?: number
  /** 每个固定步的最大接触求解轮数，默认 4。 */
  iterations?: number
  /** 法向接近速度低于此值时不反弹，默认 0。 */
  bounceThreshold?: number
  /** 每个固定子步结束后报告积分和碰撞（含空间索引）耗时，单位毫秒。未指定时不读取时钟。 */
  onTiming?: (integrateMs: number, collisionMs: number) => void
}

/** 查询矩形使用左上角坐标；宽高为零可用于点查询。 */
export interface PhysicsBounds2D {
  x: number
  y: number
  width: number
  height: number
}

export interface PhysicsWorld2D {
  readonly size: number
  /** 最近一次 advance 的累计子步数、首轮候选对与实际接触对。 */
  readonly stats: { readonly steps: number, readonly candidatePairs: number, readonly contacts: number }
  add: (options: PhysicsBodyOptions) => PhysicsBody2D
  remove: (body: PhysicsBody2D) => boolean
  clear: () => void
  move: (body: PhysicsBody2D, x: number, y: number) => void
  setVelocity: (body: PhysicsBody2D, vx: number, vy: number) => void
  impulse: (body: PhysicsBody2D, x: number, y: number) => void
  intersects: (a: PhysicsBody2D, b: PhysicsBody2D) => boolean
  query: (bounds: PhysicsBounds2D, out?: PhysicsBody2D[]) => PhysicsBody2D[]
  /** 传入实际秒数，返回剩余时间占固定步长的比例。 */
  advance: (seconds: number) => number
}

type Body = { -readonly [K in keyof PhysicsBody2D]: PhysicsBody2D[K] } & {
  circle: boolean
  inverse: number
  restitution: number
  friction: number
  low: number
  high: number
  prefix: number
}

interface Contact {
  nx: number
  ny: number
  depth: number
}

function checkPair(x: number, y: number) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new RangeError('Expected finite 2D coordinates')
  }
}

// 圆心落在矩形内时，最近点就是圆心；改用最近面的法线和完全退出所需的距离。
function contact(a: Body, b: Body, hit: Contact) {
  const dx = b.x - a.x
  const px = (a.width + b.width) / 2 - Math.abs(dx)
  if (px < 0) {
    return false
  }
  const dy = b.y - a.y
  const py = (a.height + b.height) / 2 - Math.abs(dy)
  if (py < 0) {
    return false
  }
  if (a.circle || b.circle) {
    let x = dx
    let y = dy
    let radius = (a.width + b.width) / 2
    if (a.circle !== b.circle) {
      const box = a.circle ? b : a
      radius = (a.circle ? a.width : b.width) / 2
      x -= Math.max(-box.width / 2, Math.min(x, box.width / 2))
      y -= Math.max(-box.height / 2, Math.min(y, box.height / 2))
    }
    if (x !== 0 || y !== 0) {
      const distance = x && y ? Math.hypot(x, y) : Math.abs(x || y)
      if (distance > radius) {
        return false
      }
      hit.nx = x / distance
      hit.ny = y / distance
      hit.depth = radius - distance
      return true
    }
  }
  const horizontal = px <= py
  hit.nx = horizontal ? (dx < 0 ? -1 : 1) : 0
  hit.ny = horizontal ? 0 : (dy < 0 ? -1 : 1)
  hit.depth = horizontal ? px : py
  return true
}

function resolve(a: Body, b: Body, { nx, ny, depth }: Contact, threshold: number) {
  const inverse = a.inverse + b.inverse
  if (depth > 0) {
    const correction = depth / inverse
    a.x -= correction * a.inverse * nx
    a.y -= correction * a.inverse * ny
    b.x += correction * b.inverse * nx
    b.y += correction * b.inverse * ny
  }
  const vx = b.vx - a.vx
  const vy = b.vy - a.vy
  const speed = vx * nx + vy * ny
  if (speed >= 0) {
    return depth > 0
  }
  const bounce = -speed < threshold ? 0 : Math.max(a.restitution, b.restitution)
  const normal = -(1 + bounce) * speed / inverse
  let tangent = 0
  if (a.friction && b.friction) {
    const limit = normal * Math.sqrt(a.friction * b.friction)
    tangent = Math.max(-limit, Math.min((vx * ny - vy * nx) / inverse, limit))
  }
  const ix = normal * nx - tangent * ny
  const iy = normal * ny + tangent * nx
  a.vx -= ix * a.inverse
  a.vy -= iy * a.inverse
  b.vx += ix * b.inverse
  b.vy += iy * b.inverse
  return true
}

function compare(a: Body, b: Body) {
  return a.low - b.low
}

// 帧间通常只有少量换序，优先原地插入；大量传送或初次乱序时切换为原生排序。
function sortIntervals(list: Body[]) {
  let budget = list.length * 2
  for (let i = 1; i < list.length; i++) {
    const body = list[i]!
    let j = i
    while (j && list[j - 1]!.low > body.low) {
      list[j] = list[j - 1]!
      j--
    }
    list[j] = body
    budget -= i - j
    if (budget < 0) {
      list.sort(compare)
      break
    }
  }
}

type Visit = (a: Body, b: Body) => void

function createWorld(options: PhysicsWorldOptions, grid?: (list: Body[], visit: Visit) => void): PhysicsWorld2D {
  const { gravityX = 0, gravityY = 0, iterations = 4, bounceThreshold = 0, onTiming } = options
  const now = onTiming && createElapsedTimeReader()
  checkPair(gravityX, gravityY)
  if (!Number.isSafeInteger(iterations) || iterations < 1 || !Number.isFinite(bounceThreshold) || bounceThreshold < 0) {
    throw new RangeError('Invalid physics solver options')
  }
  const list: Body[] = []
  // 网格按添加顺序求解，查询单独排序，避免查询改变下一步的冲量顺序。
  const ordered = grid ? [] : list
  const members = new Set<PhysicsBody2D>()
  const stats = { steps: 0, candidatePairs: 0, contacts: 0 }
  const hit = { nx: 0, ny: 0, depth: 0 }
  let dirty = false
  let prefixDirty = false
  let vertical = false

  function owned(body: PhysicsBody2D): Body {
    if (!members.has(body)) {
      throw new Error('Body does not belong to this world')
    }
    return body as Body
  }

  function rebuild() {
    if (!dirty) {
      return
    }
    let left = Infinity
    let right = -Infinity
    let top = Infinity
    let bottom = -Infinity
    for (const body of list) {
      left = Math.min(left, body.x)
      right = Math.max(right, body.x)
      top = Math.min(top, body.y)
      bottom = Math.max(bottom, body.y)
    }
    // 仅在另一轴明显更分散时换轴，减少近方形布局反复重排。
    if (bottom - top > 2 * (right - left)) {
      vertical = true
    }
    else if (right - left > 2 * (bottom - top)) {
      vertical = false
    }
    for (const body of list) {
      const center = vertical ? body.y : body.x
      const half = (vertical ? body.height : body.width) / 2
      body.low = center - half
      body.high = center + half
    }
    sortIntervals(ordered)
    prefixDirty = true
    dirty = false
  }

  function resetStats() {
    stats.steps = stats.candidatePairs = stats.contacts = 0
  }

  let changed = false
  let first = false
  function visit(a: Body, b: Body) {
    if (!a.inverse && !b.inverse) {
      return
    }
    if (first) {
      stats.candidatePairs++
    }
    if (contact(a, b, hit)) {
      if (first) {
        stats.contacts++
      }
      if (resolve(a, b, hit, bounceThreshold)) {
        changed = true
      }
    }
  }

  function step(dt: number) {
    stats.steps++
    const start = now ? now() : 0
    for (const body of list) {
      if (body.inverse) {
        body.vx += gravityX * dt
        body.vy += gravityY * dt
        body.x += body.vx * dt
        body.y += body.vy * dt
        dirty = true
      }
    }
    const integrated = now ? now() : 0
    for (let pass = 0; pass < iterations; pass++) {
      first = pass === 0
      changed = false
      if (grid) {
        grid(list, visit)
      }
      else {
        rebuild()
        for (let i = 0; i < list.length; i++) {
          const a = list[i]!
          for (let j = i + 1; j < list.length && list[j]!.low <= a.high; j++) {
            visit(a, list[j]!)
          }
        }
      }
      if (!changed) {
        break
      }
      dirty = true
    }
    onTiming?.(integrated - start, now!() - integrated)
  }
  const clock = createFixedStep(step, options)

  return {
    stats,
    get size() { return list.length },
    add(input) {
      const { shape, x, y, vx = 0, vy = 0, mass = 1, restitution = 0, friction = 0 } = input
      const circle = shape === 'circle'
      const inverse = mass ? 1 / mass : 0
      const width = circle ? input.radius * 2 : input.width
      const height = circle ? width : input.height
      checkPair(x, y)
      checkPair(vx, vy)
      checkPair(width, height)
      checkPair(mass, friction)
      checkPair(restitution, inverse)
      if ((!circle && shape !== 'box') || width <= 0 || height <= 0
        || mass < 0 || restitution < 0 || restitution > 1 || friction < 0) {
        throw new RangeError('Invalid physics body')
      }
      const body: Body = {
        circle,
        shape,
        x,
        y,
        width,
        height,
        mass,
        restitution,
        friction,
        vx: mass ? vx : 0,
        vy: mass ? vy : 0,
        inverse,
        low: 0,
        high: 0,
        prefix: 0,
      }
      list.push(body)
      if (grid) {
        ordered.push(body)
      }
      members.add(body)
      dirty = true
      return body
    },
    remove(body) {
      if (!members.delete(body)) {
        return false
      }
      list.splice(list.indexOf(body as Body), 1)
      if (grid) {
        ordered.splice(ordered.indexOf(body as Body), 1)
      }
      dirty = true
      return true
    },
    clear() {
      members.clear()
      list.length = ordered.length = 0
      dirty = prefixDirty = vertical = false
      resetStats()
      clock.reset()
    },
    move(body, x, y) {
      const b = owned(body)
      checkPair(x, y)
      b.x = x
      b.y = y
      dirty = true
    },
    setVelocity(body, vx, vy) {
      const b = owned(body)
      checkPair(vx, vy)
      if (b.inverse) {
        b.vx = vx
        b.vy = vy
      }
    },
    impulse(body, x, y) {
      const b = owned(body)
      checkPair(x, y)
      b.vx += x * b.inverse
      b.vy += y * b.inverse
    },
    intersects(a, b) {
      return contact(owned(a), owned(b), hit)
    },
    query({ x, y, width, height }, out = []) {
      checkPair(x, y)
      checkPair(width, height)
      if (width < 0 || height < 0) {
        throw new RangeError('Invalid query bounds')
      }
      rebuild()
      // 前缀最大右端点只为查询服务，避免在每一轮碰撞求解中维护。
      if (prefixDirty) {
        let high = -Infinity
        for (const body of ordered) {
          high = Math.max(high, body.high)
          body.prefix = high
        }
        prefixDirty = false
      }
      out.length = 0
      const right = x + width
      const bottom = y + height
      const start = vertical ? y : x
      const end = vertical ? bottom : right
      let lo = 0
      let hi = list.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (ordered[mid]!.prefix < start) {
          lo = mid + 1
        }
        else {
          hi = mid
        }
      }
      for (let i = lo; i < list.length; i++) {
        const b = ordered[i]!
        if (b.low > end) {
          break
        }
        const dx = Math.max(0, x - b.x, b.x - right)
        const dy = Math.max(0, y - b.y, b.y - bottom)
        if (dx <= b.width / 2 && dy <= b.height / 2 && (b.shape === 'box' || Math.hypot(dx, dy) <= b.width / 2)) {
          out.push(b)
        }
      }
      return out
    },
    advance(seconds) {
      resetStats()
      return clock.advance(seconds)
    },
  }
}

/** 固定步长的平移刚体世界。采用轴向扫描粗筛；不依赖画布，不启动计时器。 */
export function createPhysicsWorld2D(options: PhysicsWorldOptions = {}): PhysicsWorld2D {
  return createWorld(options)
}

/** 同尺寸密集物体用的均匀网格。格边长宜取常见物体的直径或最大边长。 */
export function createGridPhysicsWorld2D(options: PhysicsWorldOptions & { cellSize: number }): PhysicsWorld2D {
  const { cellSize } = options
  if (!Number.isFinite(cellSize) || cellSize <= 0) {
    throw new RangeError('Expected a finite positive cell size')
  }
  // 64×64 环形哈希，不依赖世界范围。远处格子的别名仅增加候选，不改变精确检测。
  const heads = new Int32Array(4096)
  let next = new Int32Array(0)
  function grid(list: Body[], visit: Visit) {
    heads.fill(-1)
    if (next.length < list.length) {
      next = new Int32Array(list.length * 2)
    }
    let large = -1
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!
      if (a.width > cellSize || a.height > cellSize) {
        next[i] = large
        large = i
        continue
      }
      // 中心只入一格；两物体半宽之和不超过格宽，遍历此前入格的邻居即可。
      const x = Math.floor(a.x / cellSize) & 63
      const y = Math.floor(a.y / cellSize) & 63
      // 三行共用列索引，按原来的左、中、右顺序访问，避免改变冲量顺序。
      const left = (x - 1) & 63
      const right = (x + 1) & 63
      for (let row = -1; row <= 1; row++) {
        const base = ((y + row) & 63) << 6
        for (let j = heads[base | left]!; j >= 0; j = next[j]!) {
          visit(a, list[j]!)
        }
        for (let j = heads[base | x]!; j >= 0; j = next[j]!) {
          visit(a, list[j]!)
        }
        for (let j = heads[base | right]!; j >= 0; j = next[j]!) {
          visit(a, list[j]!)
        }
      }
      const key = (y << 6) | x
      next[i] = heads[key]!
      heads[key] = i
    }
    // 墙和超大物体不撑大格子。大物体之间只比较一次。
    for (let i = large; i >= 0; i = next[i]!) {
      const a = list[i]!
      // 沿墙的短轴先排除远处物体，保留添加顺序与求解中实时更新的位置。
      const horizontal = a.width > a.height
      for (let j = 0; j < list.length; j++) {
        const b = list[j]!
        if (horizontal ? Math.abs(a.y - b.y) > (a.height + b.height) / 2 : Math.abs(a.x - b.x) > (a.width + b.width) / 2) {
          continue
        }
        if (j >= i && (b.width > cellSize || b.height > cellSize)) {
          continue
        }
        if (horizontal ? Math.abs(a.x - b.x) <= (a.width + b.width) / 2 : Math.abs(a.y - b.y) <= (a.height + b.height) / 2) {
          visit(a, b)
        }
      }
    }
  }
  return createWorld(options, grid)
}
