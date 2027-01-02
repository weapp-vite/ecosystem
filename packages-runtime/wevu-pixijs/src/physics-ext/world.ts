import type { FixedStepOptions } from '../gameFixedStep'
import type { ClothOptions3D, FluidOptions3D, ParticleSimulation3D, SoftBodyOptions3D } from '../studio/particles'
import type { ParticleState } from '../studio/particles/step'
import type { Polygon } from '../studio/surfaces/polygon'
import type { PolygonBody2D } from '../studio/surfaces/polygon-body'
import { createFixedStep } from '../gameFixedStep'
import { fluid } from '../studio/particles/fluid'
import { cloth, softBody } from '../studio/particles/solids'
import { collideConvex2D } from '../studio/surfaces/polygon'
import { createRestorablePolygon2D, resolvePolygonContact2D } from '../studio/surfaces/polygon-body'
import { fracturePolygon2D } from './fracture'
import { resolveParticleContact } from './particleContact'

type Point = readonly [number, number]
type Group = Omit<ParticleSimulation3D, 'advance' | 'reset'>
export interface ExtendedWorldOptions extends FixedStepOptions {
  /** 多边形使用 XY 分量，粒子使用 XYZ；默认零重力。 */
  gravity?: readonly [number, number, number]
  /** 每步的刚体碰撞与粒子接触迭代，默认 3。 */
  iterations?: number
  /** 同时存活的碎片上限，默认 128。容量不足时不移除母体。 */
  maxFragments?: number
  /** 碎片在模拟时间中的寿命，默认 6 秒。 */
  fragmentLifetime?: number
}
export interface PolygonSpec {
  vertices: Polygon
  mass?: number
  velocity?: Point
  angularVelocity?: number
  restitution?: number
  friction?: number
  /** 单个接触的法向冲量达到此值后破碎，不设置则不自动破碎。 */
  breakImpulse?: number
  /** 破碎产生的额外径向速度，默认 0。 */
  separationSpeed?: number
}
export interface ParticleSurface {
  /** 粒子与沿 Z 轴挤出的多边形接触时的半径。 */
  radius: number
  friction?: number
}
interface Material {
  restitution: number
  friction: number
}
interface Cluster extends Material {
  radius: number
  state: ParticleState
}
interface Piece extends Material {
  body: PolygonBody2D
  parent?: Piece
  expires: number
  left: number
  top: number
  right: number
  bottom: number
  threshold: number
  speed: number
}
interface Fracture {
  readonly original: PolygonBody2D
  readonly fragments: readonly PolygonBody2D[]
  readonly impulse: number
}
function finite(n: number) {
  if (!Number.isFinite(n)) {
    throw new RangeError('Expected a finite physics value')
  }
  return n
}
function positive(n: number) {
  if (finite(n) <= 0) {
    throw new RangeError('Expected a positive physics value')
  }
  return n
}
function nonnegative(n: number) {
  if (finite(n) < 0) {
    throw new RangeError('Expected a nonnegative physics value')
  }
  return n
}
function material({ restitution = 0, friction = 0 }: Partial<Material>) {
  if (nonnegative(restitution) > 1) {
    throw new RangeError('Restitution exceeds one')
  }
  return { restitution, friction: nonnegative(friction) }
}
function bounds(p: Piece) {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const [x, y] of p.body.vertices) {
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
  }
  p.left = x0
  p.right = x1
  p.top = y0
  p.bottom = y1
}
function piece(body: PolygonBody2D, m: Material, threshold: number, speed: number, parent?: Piece, expires = Infinity): Piece {
  return {
    body,
    restitution: m.restitution,
    friction: m.friction,
    threshold,
    speed,
    parent,
    expires,
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  }
}
/** 统一的固定步长世界：凸多边形在 XY 内运动，三维顶点粒子与其无限长 Z 柱面双向接触。 */
export function createExtendedWorld(options: ExtendedWorldOptions = {}) {
  const { step = 1 / 60, iterations = 3, maxFragments = 128, fragmentLifetime = 6 } = options
  if (
    !Number.isSafeInteger(iterations)
    || iterations < 1
    || iterations > 32
    || !Number.isSafeInteger(maxFragments)
    || maxFragments < 0
  ) {
    throw new RangeError('Invalid solver limits')
  }
  positive(fragmentLifetime)
  const [gx, gy, gz] = options.gravity ?? [0, 0, 0]
  const gravity = [finite(gx), finite(gy), finite(gz)] as const
  const originals = new Map<PolygonBody2D, Piece & { restore: () => void }>()
  const live = new Map<PolygonBody2D, Piece>()
  const groups = new Map<Group, Cluster>()
  const ordered: Piece[] = []
  const pending = new Map<Piece, { point: Point, impulse: number }>()
  const fractures: Fracture[] = []
  let tick = 0
  let fragments = 0
  let disposed = false
  const stats = { steps: 0, contacts: 0, particleContacts: 0, peakImpulse: 0, blocked: 0 }
  function begin() {
    if (disposed) {
      throw new Error('Physics world disposed')
    }
  }
  function resetStats() {
    stats.steps = stats.contacts = stats.particleContacts = stats.peakImpulse = stats.blocked = 0
    fractures.length = 0
  }
  function addPolygon(spec: PolygonSpec): PolygonBody2D {
    begin()
    const body = createRestorablePolygon2D(spec.vertices, spec.mass)
    const [vx, vy] = spec.velocity ?? [0, 0]
    body.vx = finite(vx)
    body.vy = finite(vy)
    const spin = finite(spec.angularVelocity ?? 0)
    body.angularVelocity = spin
    if (!body.mass && (vx || vy || body.angularVelocity || spec.breakImpulse !== undefined)) {
      throw new RangeError('Static polygons cannot move or break')
    }
    const p = piece(
      body,
      material(spec),
      spec.breakImpulse === undefined ? Infinity : positive(spec.breakImpulse),
      nonnegative(spec.separationSpeed ?? 0),
    )
    originals.set(
      body,
      Object.assign(p, {
        restore() {
          body.resetPose()
          body.vx = vx
          body.vy = vy
          body.angularVelocity = spin
        },
      }),
    )
    live.set(body, p)
    return body
  }
  function split(p: Piece, point: Point, impulse: number, speed = p.speed) {
    // 撞击密集时先核算非零边，避免为注定超预算的拆分构建临时刚体。
    const vertices = p.body.vertices
    let required = vertices.length
    if (fragments + required > maxFragments) {
      for (let i = 0; i < vertices.length; i++) {
        const a = vertices[i]!
        const b = vertices[(i + 1) % vertices.length]!
        if (a[0] === b[0] && a[1] === b[1]) {
          required--
        }
      }
    }
    if (fragments + required > maxFragments) {
      stats.blocked++
      return []
    }
    const shards = fracturePolygon2D(p.body, point, speed)
    const expiry = tick + Math.ceil(fragmentLifetime / step)
    live.delete(p.body)
    for (const shard of shards) {
      live.set(shard, piece(shard, p, Infinity, 0, p, expiry))
    }
    fragments += shards.length
    fractures.push({ original: p.body, fragments: shards, impulse })
    return shards
  }
  function shatter(body: PolygonBody2D, point: Point = [body.x, body.y], speed?: number) {
    begin()
    const p = live.get(body)
    if (!p || p.parent || !body.mass) {
      throw new Error('Expected a live dynamic parent polygon')
    }
    if (point.length !== 2) {
      throw new RangeError('Invalid fracture origin')
    }
    finite(point[0])
    finite(point[1])
    nonnegative(speed ?? p.speed)
    return split(p, point, 0, speed)
  }
  function impact(p: Piece, impulse: number, x: number, y: number) {
    if (impulse >= p.threshold && impulse > (pending.get(p)?.impulse ?? 0)) {
      pending.set(p, { point: [x, y], impulse })
    }
  }
  function collide(pass: number) {
    for (let i = 0; i < ordered.length; i++) {
      const a = ordered[i]!
      for (let j = i + 1; j < ordered.length; j++) {
        const b = ordered[j]!
        if ((!a.body.mass && !b.body.mass) || a.right < b.left || a.bottom < b.top || b.right < a.left || b.bottom < a.top) {
          continue
        }
        const hit = collideConvex2D(a.body.vertices, b.body.vertices)
        if (!hit) {
          continue
        }
        if (!pass) {
          stats.contacts++
        }
        const impulse = resolvePolygonContact2D(
          a.body,
          b.body,
          hit,
          Math.max(a.restitution, b.restitution),
          Math.sqrt(a.friction * b.friction),
        )
        if (hit.depth) {
          if (a.body.mass) {
            bounds(a)
          }
          if (b.body.mass) {
            bounds(b)
          }
        }
        stats.peakImpulse = Math.max(stats.peakImpulse, impulse)
        impact(a, impulse, hit.point[0], hit.point[1])
        impact(b, impulse, hit.point[0], hit.point[1])
      }
    }
  }
  function couple(pass: number) {
    for (const group of groups.values()) {
      const { state, radius: r } = group
      for (const p of ordered) {
        const friction = Math.sqrt(group.friction * p.friction)
        const bounce = Math.max(p.restitution, group.restitution)
        for (let i = 0; i < state.positions.length; i++) {
          const pos = state.positions[i]!
          const weight = state.weights[i]!
          if (
            (!weight && !p.body.mass)
            || pos[0] + r < p.left
            || pos[0] - r > p.right
            || pos[1] + r < p.top
            || pos[1] - r > p.bottom
          ) {
            continue
          }
          const impulse = resolveParticleContact(p.body, pos, state.velocities[i]!, weight, r, bounce, friction)
          if (impulse < 0) {
            continue
          }
          if (!pass) {
            stats.particleContacts++
          }
          if (weight) {
            state.limit?.(i)
          }
          if (p.body.mass) {
            bounds(p)
          }
          stats.peakImpulse = Math.max(stats.peakImpulse, impulse)
          impact(p, impulse, pos[0], pos[1])
        }
      }
    }
  }
  function integrate(dt: number) {
    stats.steps++
    tick++
    for (const { state } of groups.values()) {
      state.step()
    }
    ordered.length = 0
    for (const [body, p] of live) {
      if (tick >= p.expires) {
        live.delete(body)
        fragments--
        continue
      }
      if (body.mass) {
        body.vx += gx * dt
        body.vy += gy * dt
        body.advance(dt)
      }
      bounds(p)
      ordered.push(p)
    }
    for (let pass = 0; pass < iterations; pass++) {
      collide(pass)
      couple(pass)
    }
    for (const { state } of groups.values()) {
      state.refresh?.()
    }
    // 一步只拆一次。所有求解轮都看见完整母体，碎片从下一步参与碰撞。
    for (const [p, hit] of pending) {
      split(p, hit.point, hit.impulse)
    }
    pending.clear()
    ordered.length = 0
  }
  const clock = createFixedStep(integrate, options)
  function attach<O extends { gravity?: readonly [number, number, number], restitution?: number }, T extends object>(
    input: O & ParticleSurface,
    build: (options: O, dt: number) => ParticleState<T>,
  ) {
    begin()
    const m = material(input)
    const radius = positive(input.radius)
    const state = build({ ...input, gravity: input.gravity ?? gravity }, step)
    groups.set(state.view, { state, radius, ...m })
    return state.view
  }
  function reset() {
    begin()
    clock.reset()
    resetStats()
    tick = fragments = 0
    live.clear()
    ordered.length = 0
    pending.clear()
    for (const [body, p] of originals) {
      p.restore()
      live.set(body, p)
    }
    for (const { state } of groups.values()) {
      state.reset()
    }
  }
  function clear() {
    clock.reset()
    resetStats()
    tick = fragments = 0
    ordered.length = 0
    pending.clear()
    live.clear()
    originals.clear()
    groups.clear()
  }
  return {
    get tick() {
      return tick
    },
    get size() {
      return live.size
    },
    get groupCount() {
      return groups.size
    },
    get fragmentCount() {
      return fragments
    },
    /** 最近一次 advance 或单步中，按每个子步第一轮计接触，峰值冲量包含后续迭代。 */
    stats: stats as Readonly<typeof stats>,
    fractures: fractures as readonly Fracture[],
    addPolygon,
    shatter,
    addCloth: (spec: ClothOptions3D & ParticleSurface) => attach(spec, cloth),
    addSoftBody: (spec: SoftBodyOptions3D & ParticleSurface) => attach(spec, softBody),
    addFluid: (spec: FluidOptions3D & ParticleSurface) => attach(spec, fluid),
    removeParticles(group: Group) {
      return groups.delete(group)
    },
    remove(body: PolygonBody2D) {
      const parent = originals.get(body)
      if (parent) {
        originals.delete(body)
        live.delete(body)
        for (const [child, p] of live) {
          if (p.parent === parent) {
            live.delete(child)
            fragments--
          }
        }
        return true
      }
      if (!live.delete(body)) {
        return false
      }
      fragments--
      return true
    },
    polygons: () => live.keys(),
    isFragment: (body: PolygonBody2D) => !!live.get(body)?.parent,
    advance(seconds: number) {
      begin()
      nonnegative(seconds)
      resetStats()
      return clock.advance(seconds)
    },
    step() {
      begin()
      resetStats()
      clock.reset()
      integrate(step)
    },
    reset,
    clear,
    dispose() {
      clear()
      disposed = true
    },
  }
}
