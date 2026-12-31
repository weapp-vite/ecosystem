import type { RotatingWorldOptions3D } from '../3d/rotatingWorld'
import type { Rotating, RotatingBody3D, RotatingBodyOptions3D, XYZ } from '../3d/rotationTypes'
import type { FixedStep } from '../gameFixedStep'
import type { ClothOptions3D, Fluid3D, FluidOptions3D, ParticleOptions3D, ParticleSimulation3D, SoftBody3D, SoftBodyOptions3D } from './particles'
import type { ParticleState } from './particles/step'
import { jointWorld } from '../3d/joints'
import { set } from '../3d/rigidMath'
import { vector } from '../3d/rigidWorld'
import { fluid } from './particles/fluid'
import { cloth, softBody } from './particles/solids'

export interface ParticleContactOptions3D {
  /** 粒子与刚体接触的球半径，独立于流体的邻域半径。 */
  radius: number
  /** 非负摩擦系数，默认 0。与刚体取几何平均；恢复系数取两者较小值。 */
  friction?: number
}

/** 由世界统一推进和重置，仍可直接施加粒子冲量。 */
export type CoupledParticles3D = Omit<ParticleSimulation3D, keyof FixedStep>
export type CoupledFluid3D = Omit<Fluid3D, keyof FixedStep>
export type CoupledSoftBody3D = Omit<SoftBody3D, keyof FixedStep>

interface Group {
  system: ParticleState
  sphere: Rotating
}

type Initial = Pick<Rotating, 'position' | 'rotation' | 'velocity' | 'angularVelocity'>

/**
 * 旋转刚体、关节和粒子共用固定步。粒子默认继承世界重力（默认零），也可单独指定。
 * 每步先求解各组内部约束，再交替求解粒子与刚体、关节及刚体间接触。
 * 使用离散检测，不在不同粒子组之间求解接触；高速运动请减小 step。
 */
export function createCoupledWorld3D(options: RotatingWorldOptions3D = {}) {
  const dt = options.step ?? 1 / 60
  const gravity = vector(options.gravity ?? [0, 0, 0])
  const initial = new Map<RotatingBody3D, Initial>()
  const groups: Group[] = []
  const candidates: RotatingBody3D[] = []
  const low: XYZ = [0, 0, 0]
  const high: XYZ = [0, 0, 0]
  const stats = { candidatePairs: 0, contacts: 0 }

  const { world, state } = jointWorld(options, {
    begin() {
      for (let i = 0; i < groups.length; i++) {
        groups[i]!.system.step()
      }
      return groups.length > 0
    },
    solve(pass) {
      if (!world.size) {
        return false
      }
      const { member, detect, solver, hit } = state
      let changed = false
      for (let g = 0; g < groups.length; g++) {
        const { system, sphere } = groups[g]!
        const r = sphere.radius * (1 + 1e-12)
        for (let i = 0; i < system.positions.length; i++) {
          const p = system.positions[i]!
          set(low, p[0] - r, p[1] - r, p[2] - r)
          set(high, p[0] + r, p[1] + r, p[2] + r)
          // 与刚体扫掠共用本轮冻结的区间索引，候选缓存最多容纳一粒所命中的刚体。
          world.query(low, high, candidates)
          if (!candidates.length) {
            continue
          }
          sphere.position = p
          sphere.velocity = system.velocities[i]!
          sphere.inverse = system.weights[i]!
          for (let j = 0; j < candidates.length; j++) {
            const body = member(candidates[j]!)
            if (!sphere.inverse && !body.inverse) {
              continue
            }
            const depth = detect(sphere, body, hit)
            if (!pass) {
              stats.candidatePairs++
              stats.contacts += Number(depth >= 0)
            }
            if (depth < 0) {
              continue
            }
            // 质点不存储自旋。把作用点放在粒心，切向冲量的力矩也由真实力臂决定。
            set(hit.point, p[0], p[1], p[2])
            if (solver.solve(sphere, body, hit, depth)) {
              changed = true
              if (body.sleeping) {
                world.wake(body)
              }
              if (sphere.inverse) {
                system.limit?.(i)
              }
            }
          }
        }
      }
      candidates.length = 0
      return changed
    },
    finish() {
      for (let i = 0; i < groups.length; i++) {
        groups[i]!.system.refresh?.()
      }
    },
  })

  function attach<O extends ParticleOptions3D, T extends object>(input: O & ParticleContactOptions3D, build: (options: O, dt: number) => ParticleState<T>) {
    // 每组复用一个无自转的球形接触代理，不加入刚体索引。质量倒数按粒子是否固定切换。
    const sphere = state.create({ position: [0, 0, 0], mass: 0, radius: input.radius, friction: input.friction ?? 0, restitution: input.restitution ?? 0 })
    const system = build({ ...input, gravity: input.gravity ?? gravity }, dt)
    groups.push({ system, sphere })
    return system.view
  }

  function advance(seconds: number) {
    stats.candidatePairs = stats.contacts = 0
    return world.advance(seconds)
  }

  return {
    ...world,
    get size() { return world.size },
    get jointCount() { return world.jointCount },
    /** 本次 advance 各子步首轮的粒子与刚体候选对和接触数，不重复统计迭代。 */
    particleStats: stats as Readonly<typeof stats>,
    advance,
    add(input: RotatingBodyOptions3D) {
      const body = world.add(input)
      initial.set(body, {
        position: vector(body.position),
        velocity: vector(body.velocity),
        rotation: vector(body.rotation),
        angularVelocity: vector(body.angularVelocity),
      })
      return body
    },
    remove(body: RotatingBody3D) {
      initial.delete(body)
      return world.remove(body)
    },
    addCloth(input: ClothOptions3D & ParticleContactOptions3D): CoupledParticles3D {
      return attach(input, cloth)
    },
    addSoftBody(input: SoftBodyOptions3D & ParticleContactOptions3D): CoupledSoftBody3D {
      return attach(input, softBody)
    },
    addFluid(input: FluidOptions3D & ParticleContactOptions3D): CoupledFluid3D {
      return attach(input, fluid)
    },
    /** 移除整组粒子；非本世界成员或重复移除返回 false。 */
    removeParticles(value: CoupledParticles3D) {
      const index = groups.findIndex(group => group.system.view === value)
      if (index < 0) {
        return false
      }
      groups.splice(index, 1)
      return true
    },
    /** 原位恢复现有成员的初始状态和时钟，保留关节，不恢复已移除的成员。 */
    reset() {
      world.resetClock()
      state.resetStats()
      stats.candidatePairs = stats.contacts = 0
      for (const [body, rest] of initial) {
        const b = state.member(body, true)
        vector(rest.position, b.position)
        vector(rest.velocity, b.velocity)
        vector(rest.rotation, b.rotation)
        vector(rest.angularVelocity, b.angularVelocity)
        state.solver.orient(b)
        b.parent = undefined
        b.sleeping = b.supported = false
        b.idle = 0
      }
      for (const group of groups) {
        group.system.reset()
      }
    },
    clear() {
      groups.length = 0
      initial.clear()
      stats.candidatePairs = stats.contacts = 0
      world.clear()
    },
  }
}
