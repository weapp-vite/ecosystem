import type { FixedStepOptions } from '../gameFixedStep'
import type { SphereHit3D } from './collision'
import { createFixedStep } from '../gameFixedStep'
import { resolveSphere3D } from './collision'

type XYZ = [number, number, number]
type Vec = Readonly<XYZ>

const finite = Number.isFinite

export type RigidBodyOptions3D = {
  position: Vec
  velocity?: Vec
  /** 0 为固定体，默认 1。 */
  mass?: number
  restitution?: number
  friction?: number
} & ({ radius: number, halfSize?: never } | { halfSize: Vec, radius?: never })

export interface RigidBody3D {
  readonly position: Vec
  readonly velocity: Vec
  readonly halfSize: Vec
  /** 盒体为 0。 */
  readonly radius: number
}

export interface Body extends RigidBody3D {
  position: XYZ
  velocity: XYZ
  inverse: number
  restitution: number
  friction: number
  sleeping?: boolean
  extent: Vec
  low: XYZ
  high: XYZ
  prefix: number
}

export interface RigidWorldOptions3D extends FixedStepOptions {
  gravity?: Vec
  iterations?: number
}

export function vector(v: Vec, out: XYZ = [0, 0, 0]): XYZ {
  if (v.length !== 3 || !v.every(finite)) {
    throw new RangeError('Expected a finite 3D vector')
  }
  out[0] = v[0]
  out[1] = v[1]
  out[2] = v[2]
  return out
}

export function body(options: RigidBodyOptions3D): Body {
  const { mass = 1, restitution = 0, friction = 0.3, radius = 0, halfSize: dimensions, velocity: initial } = options
  const inverse = mass === 0 ? 0 : 1 / mass
  const halfSize = vector(dimensions ?? [radius, radius, radius])
  if (!halfSize.every(n => n > 0) || (dimensions && options.radius !== undefined) || !finite(mass) || mass < 0 || !finite(inverse) || !(restitution >= 0 && restitution <= 1) || !finite(friction) || friction < 0) {
    throw new RangeError('Invalid 3D body')
  }
  const velocity: XYZ = initial == null ? [0, 0, 0] : vector(initial)
  if (!inverse) {
    velocity.fill(0)
  }
  return { prefix: 0, position: vector(options.position), velocity, halfSize, extent: halfSize, radius, inverse, friction, restitution, low: [0, 0, 0], high: [0, 0, 0] }
}

// 单位法线从 B 指向 A。球心在盒内时从最近面推出，不能把零距离当作无接触。
function contact(a: Body, b: Body, n: XYZ) {
  const radius = a.radius + b.radius
  const box = a.radius ? b : a
  let depth = Infinity
  let axis = 0
  let sign = 1
  let squared = 0
  for (let k = 0; k < 3; k++) {
    const delta = a.position[k]! - b.position[k]!
    const overlap = a.halfSize[k]! + b.halfSize[k]! - Math.abs(delta)
    if (overlap < 0) {
      return -1
    }
    if (overlap < depth) {
      depth = overlap
      axis = k
      sign = delta < 0 ? -1 : 1
    }
    if (radius) {
      const extent = box.radius ? 0 : box.halfSize[k]!
      const gap = delta > extent ? delta - extent : delta < -extent ? delta + extent : 0
      n[k] = gap
      squared += gap * gap
    }
  }
  // 在放大后的尺度先算单位向量，避免最小非零双精度数的长度舍入成单个分量。
  const factor = radius && squared < 1e-300 ? 2 ** 600 : 1
  const length = factor === 1 ? Math.sqrt(squared) : Math.hypot(n[0] * factor, n[1] * factor, n[2] * factor)
  if (!length) {
    n.fill(0)
    n[axis] = sign
    return depth
  }
  const overlap = radius - length / factor
  if (overlap >= 0) {
    for (let k = 0; k < 3; k++) {
      n[k] = n[k]! * factor / length
    }
  }
  return overlap
}

function solve(a: Body, b: Body, hit: SphereHit3D, depth: number) {
  const sum = a.inverse + b.inverse
  const n = hit.normal
  const av = a.velocity
  const bv = b.velocity
  const impulse = resolveSphere3D(hit, av, bv, a.inverse, b.inverse, Math.min(a.restitution, b.restitution))
  const x = av[0] - bv[0]
  const y = av[1] - bv[1]
  const z = av[2] - bv[2]
  const vn = x * n[0] + y * n[1] + z * n[2]
  const tangent = Math.hypot(x - vn * n[0], y - vn * n[1], z - vn * n[2])
  const drag = tangent && impulse ? Math.min(1 / sum, impulse * Math.sqrt(a.friction * b.friction) / tangent) : 0
  for (let k = 0; k < 3; k++) {
    const slide = (av[k]! - bv[k]! - vn * n[k]!) * drag
    av[k] -= slide * a.inverse
    bv[k] += slide * b.inverse
    const correction = depth * n[k]! / sum
    a.position[k] += correction * a.inverse
    b.position[k] -= correction * b.inverse
  }
  return depth > 0 || impulse > 0
}

export type Sweep<B> = (bodies: B[], axis: number, margin: number, visit: (a: B, b: B) => boolean) => void

/** 与刚体共享同一子步；即使全部刚体休眠，外部约束也可能将其唤醒。 */
export interface Coupling3D {
  begin: () => boolean
  solve: (pass: number) => boolean
  finish: () => void
}

function scan<B extends Body>(bodies: B[], axis: number, margin: number, visit: (a: B, b: B) => boolean) {
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i]!
    const end = a.high[axis]! + margin
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j]!
      if (b.low[axis]! > end) {
        break
      }
      visit(a, b)
    }
  }
}

/** 平动和转动世界共用步进、空间索引、所有权与求解轮次。 */
export function makeWorld<P extends RigidBody3D, B extends Body & P, O extends RigidBodyOptions3D>(
  options: RigidWorldOptions3D,
  create: (options: O) => B,
  detect: (a: B, b: B) => number,
  respond: (a: B, b: B, depth: number) => boolean,
  integrate?: (body: B, dt: number) => void,
  finish?: (bodies: B[], dt: number) => void,
  constrain?: (dt: number, pass: number) => boolean,
  sweep: Sweep<B> = scan,
  coupling?: Coupling3D,
) {
  const { gravity: acceleration, iterations = 4 } = options
  const gravity: XYZ = acceleration == null ? [0, 0, 0] : vector(acceleration)
  if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > 64) {
    throw new RangeError('Expected 1–64 iterations')
  }
  const bodies: B[] = []
  const members = new Map<P, B>()
  const stats = { steps: 0, candidatePairs: 0, contacts: 0 }
  const min: XYZ = [0, 0, 0]
  const max: XYZ = [0, 0, 0]
  let axis = 0
  let margin = 0
  let dirty = true
  function compare(a: Body, b: Body) {
    return a.low[axis]! - b.low[axis]!
  }
  function index() {
    if (!dirty) {
      return
    }
    min.fill(Infinity)
    max.fill(-Infinity)
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i]!
      for (let k = 0; k < 3; k++) {
        const p = b.position[k]!
        b.low[k] = p - b.extent[k]!
        b.high[k] = p + b.extent[k]!
        min[k] = Math.min(min[k]!, p)
        max[k] = Math.max(max[k]!, p)
      }
    }
    axis = 0
    for (let k = 1; k < 3; k++) {
      if (max[k]! - min[k]! > max[axis]! - min[axis]!) {
        axis = k
      }
    }
    bodies.sort(compare)
    // 前缀右端点单调递增，二分查询时不会跳过横跨多个短区间的大体。
    let end = -Infinity
    let widest = 0
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i]!
      end = b.prefix = Math.max(end, b.high[axis]!)
      widest = Math.max(widest, b.extent[axis]!)
    }
    // 仅扫掠提前退出需要覆盖窄相的相切容差；排序和查询仍用原始边界。
    margin = widest * 2e-12
    dirty = false
  }
  function member(value: P, invalidate = false) {
    const owned = members.get(value)
    if (!owned) {
      throw new Error('Body does not belong to this world')
    }
    dirty ||= invalidate
    return owned
  }
  let changed = false
  let first = false
  function visit(a: B, b: B) {
    if ((!a.inverse || a.sleeping) && (!b.inverse || b.sleeping)) {
      return false
    }
    const depth = detect(a, b)
    if (first) {
      stats.candidatePairs++
      stats.contacts += Number(depth >= 0)
    }
    if (depth < 0) {
      return false
    }
    changed = respond(a, b, depth) || changed
    dirty ||= depth > 0
    return depth > 0
  }
  const clock = createFixedStep((dt) => {
    stats.steps++
    let active = coupling && coupling.begin()
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i]!
      if (b.inverse && !b.sleeping) {
        active = true
        integrate?.(b, dt)
        for (let k = 0; k < 3; k++) {
          b.velocity[k] += gravity[k]! * dt
          b.position[k] += b.velocity[k]! * dt
        }
      }
    }
    if (!active) {
      return
    }
    dirty = true
    for (let pass = 0; pass < iterations; pass++) {
      first = pass === 0
      changed = !!constrain && constrain(dt, pass)
      dirty ||= changed
      index()
      sweep(bodies, axis, margin, visit)
      if (!changed) {
        break
      }
    }
    coupling?.finish()
    finish?.(bodies, dt)
  }, options)
  function resetStats() {
    stats.steps = stats.candidatePairs = stats.contacts = 0
  }
  const world = {
    get size() {
      return bodies.length
    },
    stats: stats as Readonly<typeof stats>,
    add(options: O): P {
      const b = create(options)
      bodies.push(b)
      members.set(b, b)
      dirty = true
      return b
    },
    remove(value: P) {
      const owned = members.get(value)
      if (!owned) {
        return false
      }
      members.delete(value)
      bodies.splice(bodies.indexOf(owned), 1)
      dirty = true
      return true
    },
    /** 保留刚体，只重置固定步的时间余量。 */
    resetClock: clock.reset,
    clear() {
      members.clear()
      bodies.length = 0
      clock.reset()
      resetStats()
    },
    move(value: P, position: Vec) {
      vector(position, member(value, true).position)
    },
    setVelocity(value: P, velocity: Vec) {
      const b = member(value)
      if (b.inverse) {
        vector(velocity, b.velocity)
      }
    },
    intersects(a: P, b: P) {
      return detect(member(a), member(b)) >= 0
    },
    /** 包围盒候选查询，包含边界相切。 */
    query(low: Vec, high: Vec, out: P[] = []) {
      for (let k = 0; k < 3; k++) {
        if (!finite(low[k]) || !finite(high[k]) || low[k]! > high[k]!) {
          throw new RangeError('Invalid query bounds')
        }
      }
      index()
      out.length = 0
      let start = 0
      let end = bodies.length
      while (start < end) {
        const mid = (start + end) >>> 1
        if (bodies[mid]!.prefix < low[axis]!) {
          start = mid + 1
        }
        else {
          end = mid
        }
      }
      for (let i = start; i < bodies.length; i++) {
        const b = bodies[i]!
        if (b.low[axis]! > high[axis]!) {
          break
        }
        let k = 0
        while (k < 3 && b.high[k]! >= low[k]! && b.low[k]! <= high[k]!) {
          k++
        }
        if (k === 3) {
          out.push(b)
        }
      }
      return out
    },
    advance(seconds: number) {
      resetStats()
      return clock.advance(seconds)
    },
  }
  return { world, member, bodies, members, resetStats }
}

/** 平动刚体世界。每轮冻结包围盒，以跨度最大的轴排序，修正产生的新接触在下一轮重检。 */
export function createRigidWorld3D(options: RigidWorldOptions3D = {}) {
  const hit: SphereHit3D = { time: 0, normal: [0, 0, 0] }
  return makeWorld<RigidBody3D, Body, RigidBodyOptions3D>(options, body, (a, b) => contact(a, b, hit.normal), (a, b, depth) => solve(a, b, hit, depth)).world
}
