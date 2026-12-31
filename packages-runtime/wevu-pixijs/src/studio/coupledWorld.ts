import type { RotatingWorldOptions3D } from '../3d/rotatingWorld'
import type { Rotating, RotatingBody3D, RotatingBodyOptions3D, XYZ } from '../3d/rotationTypes'
import type { FixedStep } from '../gameFixedStep'
import type { ClothOptions3D, Fluid3D, FluidOptions3D, ParticleOptions3D, ParticleSimulation3D, SoftBody3D, SoftBodyOptions3D } from './particles'
import type { ParticleState } from './particles/step'
import { jointWorld } from '../3d/joints'
import { set } from '../3d/rigidMath'
import { vector } from '../3d/rigidWorld'
import { fluid } from './particles/fluid'
import { particleGrid } from './particles/grid'
import { cloth, softBody } from './particles/solids'

export type CoupledWorldOptions3D = RotatingWorldOptions3D & {
  /** 启用不同粒子组之间的球形接触，默认关闭。组内仍只求解原有约束或流体力。 */
  particleCollisions?: boolean
}

export interface ParticleContactOptions3D {
  /** 粒子与刚体或其他组粒子接触的球半径，独立于流体的邻域半径。 */
  radius: number
  /** 非负摩擦系数，默认 0。与接触对象取几何平均；恢复系数取两者较小值。 */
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

function bindParticle({ sphere, system }: Group, index: number) {
  sphere.position = system.positions[index]!
  sphere.velocity = system.velocities[index]!
  sphere.inverse = system.weights[index]!
  return sphere
}

/**
 * 旋转刚体、关节和粒子共用固定步。粒子默认继承世界重力（默认零），也可单独指定。
 * 每步先求解各组内部约束，再交替求解可选的跨组接触、粒子与刚体、关节及刚体间接触。
 * 粒子只在顶点球上做离散检测，不覆盖网格面；高速运动请减小 step。
 */
export function createCoupledWorld3D(options: CoupledWorldOptions3D = {}) {
  const dt = options.step ?? 1 / 60
  const gravity = vector(options.gravity ?? [0, 0, 0])
  const initial = new Map<RotatingBody3D, Initial>()
  const groups: Group[] = []
  const candidates: RotatingBody3D[] = []
  const low: XYZ = [0, 0, 0]
  const high: XYZ = [0, 0, 0]
  const stats = { candidatePairs: 0, contacts: 0 }
  const pairStats = { candidatePairs: 0, contacts: 0 }
  const { particleCollisions } = options
  let solvePairs: ((pass: number) => boolean) | undefined

  const { world, state } = jointWorld(options, {
    begin() {
      for (let i = 0; i < groups.length; i++) {
        groups[i]!.system.step()
      }
      return groups.length > 0
    },
    solve(pass) {
      let changed = solvePairs?.(pass) ?? false
      if (!world.size) {
        return changed
      }
      const { member, detect, solver, hit } = state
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
          bindParticle(groups[g]!, i)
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

  function createPairSolver() {
    // 仅在成员变动后重建连续区间和位置引用；格宽覆盖任意两粒的半径和及窄相相切容差。
    const positions: XYZ[] = []
    const owners: { group: Group, start: number }[] = []
    let radius = 0
    for (const group of groups) {
      const owner = { group, start: positions.length }
      radius = Math.max(radius, group.sphere.radius)
      for (const p of group.system.positions) {
        positions.push(p)
        owners.push(owner)
      }
    }
    const grid = particleGrid(positions, 2 * radius * (1 + 1e-12))
    const { detect, solver, hit } = state
    let first = false
    let changed = false

    function visit(i: number, j: number) {
      const left = owners[i]!
      const right = owners[j]!
      const ia = i - left.start
      const ib = j - right.start
      const a = bindParticle(left.group, ia)
      const b = bindParticle(right.group, ib)
      if (!a.inverse && !b.inverse) {
        return
      }
      const depth = detect(a, b, hit)
      if (first) {
        pairStats.candidatePairs++
        pairStats.contacts += Number(depth >= 0)
      }
      if (depth < 0) {
        return
      }
      // 两球心恰好重合时，沿来向分开；相对静止时保留窄相的确定性法线。
      if (a.position[0] === b.position[0] && a.position[1] === b.position[1] && a.position[2] === b.position[2]) {
        const x = b.velocity[0] - a.velocity[0]
        const y = b.velocity[1] - a.velocity[1]
        const z = b.velocity[2] - a.velocity[2]
        const speed = Math.hypot(x, y, z)
        if (speed) {
          set(hit.normal, x / speed, y / speed, z / speed)
        }
      }
      // 两个代理的转动惯量倒数均为零；复用世界的反弹阈值、摩擦与质量加权修正。
      if (solver.solve(a, b, hit, depth)) {
        changed = true
        a.angularMomentum.fill(0)
        b.angularMomentum.fill(0)
        if (a.inverse) {
          left.group.system.limit?.(ia)
        }
        if (b.inverse) {
          right.group.system.limit?.(ib)
        }
      }
    }

    return (pass: number) => {
      changed = false
      first = !pass
      grid.rebuild()
      let start = 0
      for (let g = 0; g < groups.length - 1; g++) {
        const end = start + groups[g]!.system.positions.length
        grid.pairs(visit, start, end)
        start = end
      }
      return changed
    }
  }

  function attach<O extends ParticleOptions3D, T extends object>(input: O & ParticleContactOptions3D, build: (options: O, dt: number) => ParticleState<T>) {
    // 每组复用一个无自转的球形接触代理，不加入刚体索引。质量倒数按粒子是否固定切换。
    const sphere = state.create({ position: [0, 0, 0], mass: 0, radius: input.radius, friction: input.friction ?? 0, restitution: input.restitution ?? 0 })
    const system = build({ ...input, gravity: input.gravity ?? gravity }, dt)
    groups.push({ system, sphere })
    solvePairs = undefined
    return system.view
  }

  function resetParticleStats() {
    stats.candidatePairs = stats.contacts = 0
    pairStats.candidatePairs = pairStats.contacts = 0
  }

  function advance(seconds: number) {
    if (particleCollisions && groups.length > 1) {
      solvePairs ??= createPairSolver()
    }
    resetParticleStats()
    return world.advance(seconds)
  }

  return {
    ...world,
    get size() { return world.size },
    get jointCount() { return world.jointCount },
    /** 本次 advance 各子步首轮的粒子与刚体候选对和接触数，不重复统计迭代。 */
    particleStats: stats as Readonly<typeof stats>,
    /** 本次 advance 各子步首轮的跨组粒子候选对和接触数，不含双固定点。 */
    particlePairStats: pairStats as Readonly<typeof pairStats>,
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
      solvePairs = undefined
      return true
    },
    /** 原位恢复现有成员的初始状态和时钟，保留关节，不恢复已移除的成员。 */
    reset() {
      world.resetClock()
      state.resetStats()
      resetParticleStats()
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
      solvePairs = undefined
      initial.clear()
      resetParticleStats()
      world.clear()
    },
  }
}
