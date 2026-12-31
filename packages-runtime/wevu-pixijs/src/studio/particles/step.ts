import type { XYZ } from '../../3d/rotationTypes'
import type { FixedStep } from '../../gameFixedStep'
import { add, dot, set } from '../../3d/rigidMath'
import { vector } from '../../3d/rigidWorld'
import { createFixedStep } from '../../gameFixedStep'

type Vec = Readonly<XYZ>

export interface ParticleOptions3D {
  /** 世界空间初始位置，创建时复制；每个粒子的质量为 1。 */
  positions: readonly Vec[]
  /** 默认沿 -Y 加速 9.81。 */
  gravity?: Vec
  /** 粒子中心可到达的最小、最大坐标；相等的分量将运动限制在平面内。 */
  bounds?: { min: Vec, max: Vec }
  /** 边界法向恢复系数，范围 0 到 1，默认 0。 */
  restitution?: number
  /** 每秒速度衰减率，非负，默认 0.2。 */
  damping?: number
}

/** advance 以秒计，固定 60 Hz，单次最多追赶 5 步；无宿主时钟或绘制依赖。 */
export interface ParticleSimulation3D extends FixedStep {
  /** 与 velocities 一样，原位更新，可长期持有引用。 */
  readonly positions: readonly Vec[]
  readonly velocities: readonly Vec[]
  /** 施加瞬时速度变化，省略下标时作用于全部自由粒子。 */
  impulse: (delta: Vec, index?: number) => void
  /** 恢复构造时的坐标、零速度和时钟。 */
  reset: () => void
}

export function checkIndex(i: number, count: number) {
  if (!Number.isInteger(i) || i < 0 || i >= count) {
    throw new RangeError('Invalid particle index')
  }
}

export function buffers(count: number): XYZ[] {
  return Array.from({ length: count }, (): XYZ => [0, 0, 0])
}

interface Solver {
  accelerate?: (dt: number) => void
  project?: () => void
  iterations?: number
  refresh?: () => void
  maxSpeed?: number
}

export interface ParticleState<T extends object = object> {
  view: T & Omit<ParticleSimulation3D, keyof FixedStep>
  positions: XYZ[]
  velocities: XYZ[]
  weights: Uint8Array
  step: () => void
  reset: () => void
  refresh?: () => void
  limit?: (index: number) => void
}

/** 独立运行时才创建时钟，耦合世界直接调度同一个粒子求解器。 */
export function standalone<T extends object>(state: ParticleState<T>) {
  const clock = createFixedStep(() => {
    state.step()
    state.refresh?.()
  })
  return Object.assign(state.view, {
    advance: clock.advance,
    reset() {
      clock.reset()
      state.reset()
    },
  })
}

export function particles(options: ParticleOptions3D, dt: number, pinned?: readonly number[]) {
  const { restitution = 0, damping = 0.2 } = options
  const count = options.positions.length
  if (!count || !(restitution >= 0 && restitution <= 1 && damping >= 0 && Number.isFinite(damping))) {
    throw new RangeError('Invalid particle settings')
  }
  const gravity = vector(options.gravity ?? [0, -9.81, 0])
  const min = options.bounds && vector(options.bounds.min)
  const max = options.bounds && vector(options.bounds.max)
  const rest = options.positions.map(p => vector(p))
  if (min && max && rest.some(p => p.some((n, k) => n < min[k]! || n > max[k]!))) {
    throw new RangeError('Initial particles must be inside bounds')
  }
  const positions = rest.map(p => vector(p))
  const velocities = buffers(count)
  const weights = new Uint8Array(count).fill(1)
  if (pinned) {
    for (const i of pinned) {
      checkIndex(i, count)
      weights[i] = 0
    }
  }

  function impulse(delta: Vec, index?: number) {
    if (index !== undefined) {
      checkIndex(index, count)
    }
    const [x, y, z] = delta
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new RangeError('Expected a finite impulse')
    }
    const end = index === undefined ? count : index + 1
    for (let i = index ?? 0; i < end; i++) {
      if (weights[i]) {
        const v = velocities[i]!
        set(v, v[0] + x, v[1] + y, v[2] + z)
      }
    }
  }

  function run<T extends object>({ accelerate, project, iterations = 1, refresh, maxSpeed = Infinity }: Solver, fields: T): ParticleState<T> {
    const previous = project && buffers(count)
    const drag = Math.exp(-damping * dt)
    const limit2 = maxSpeed * maxSpeed
    function step() {
      accelerate?.(dt)
      for (let i = 0; i < count; i++) {
        if (!weights[i]) {
          continue
        }
        const p = positions[i]!
        const v = velocities[i]!
        if (previous) {
          set(previous[i]!, p[0], p[1], p[2])
        }
        add(v, gravity, dt)
        const speed2 = maxSpeed === Infinity ? 0 : dot(v, v)
        const scale = speed2 * drag * drag > limit2 ? maxSpeed / Math.sqrt(speed2) : drag
        set(v, v[0] * scale, v[1] * scale, v[2] * scale)
        add(p, v, dt)
      }
      for (let pass = 0; pass < iterations; pass++) {
        project?.()
        if (min && max) {
          for (let i = 0; i < count; i++) {
            const p = positions[i]!
            for (let k = 0; k < 3; k++) {
              p[k] = Math.max(min[k]!, Math.min(max[k]!, p[k]!))
            }
          }
        }
      }
      if (previous || min) {
        for (let i = 0; i < count; i++) {
          const p = positions[i]!
          const v = velocities[i]!
          for (let k = 0; k < 3; k++) {
            const incoming = v[k]!
            const speed = previous && weights[i] ? (p[k]! - previous[i]![k]!) / dt : incoming
            if (min && max && min[k] === max[k]) {
              v[k] = 0
            }
            else if (min && p[k] === min[k] && speed <= 0) {
              v[k] = Math.max(0, -incoming * restitution)
            }
            else if (max && p[k] === max[k] && speed >= 0) {
              v[k] = Math.min(0, -incoming * restitution)
            }
            else {
              v[k] = speed
            }
          }
        }
      }
    }
    // 刚体可能在预测之后再次把粒子推到边界外；只修正涉碰粒子，不重建约束速度。
    function limit(index: number) {
      const p = positions[index]!
      const v = velocities[index]!
      for (let k = 0; k < 3; k++) {
        const lo = min![k]!
        const hi = max![k]!
        p[k] = Math.max(lo, Math.min(hi, p[k]!))
        if (lo === hi) {
          v[k] = 0
        }
        else if ((p[k] === lo && v[k]! < 0) || (p[k] === hi && v[k]! > 0)) {
          v[k] = -v[k]! * restitution
        }
      }
    }
    refresh?.()
    return {
      view: Object.assign(fields, { positions, velocities, impulse }),
      positions,
      velocities,
      weights,
      step,
      refresh,
      limit: min && limit,
      reset() {
        for (let i = 0; i < count; i++) {
          vector(rest[i]!, positions[i]!)
          velocities[i]!.fill(0)
        }
        refresh?.()
      },
    }
  }
  return { positions, velocities, weights, run }
}
