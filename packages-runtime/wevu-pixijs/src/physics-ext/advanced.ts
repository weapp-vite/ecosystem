import type { SpatialSoftSpec } from './softContact'
import type { ExtendedWorldOptions3D, SpatialHooks } from './space'
import type { MeshSpec3D, SolidSpec3D, SpatialBody3D, SpatialState } from './spatialBody'
import type { SpatialJointOptions } from './spatialJoints'
import { continuousSolver } from './continuous'
import { createSoftPairs } from './softPairs'
import { spatialWorld } from './space'
import { createSpatialJoints } from './spatialJoints'

export interface AdvancedWorldOptions3D extends ExtendedWorldOptions3D {
  /** 启用全部刚体的连续检测，默认仅扫掠单独指定 continuous 的物体。 */
  continuous?: boolean
  /** 每个固定步最多处理的连续命中次数；超限时停止剩余运动，不跨越未求解的接触。 */
  maxImpacts?: number
  /** 不同软体之间的表面接触，默认开启。 */
  softCollisions?: boolean
}
export type ContinuousHullSpec = SolidSpec3D & { continuous?: boolean }
export type ContinuousMeshSpec = MeshSpec3D & { continuous?: boolean }
export type CollidingSoftSpec = SpatialSoftSpec & { selfCollision?: boolean }

interface SpatialForces {
  beforeMove?: (items: readonly SpatialState[], dt: number, disabled: SpatialHooks['disabled']) => void
  finish: () => void
  detach: SpatialHooks['detach']
  reset: () => void
  clear: () => void
}
export function advancedSpace(options: AdvancedWorldOptions3D, forces?: SpatialForces) {
  const { continuous = false, maxImpacts = 12, softCollisions = true } = options
  if (!Number.isSafeInteger(maxImpacts) || maxImpacts < 1 || maxImpacts > 256) {
    throw new RangeError('Expected 1–256 continuous impacts')
  }
  const joints = createSpatialJoints()
  const pairs = createSoftPairs()
  const sweep = continuousSolver(maxImpacts, joints.disabled)
  const stats = { selfContacts: 0, betweenContacts: 0, softImpulse: 0 }
  let step = 0
  let first = false
  function note(self: boolean, impulse: number) {
    if (first) {
      if (self) {
        stats.selfContacts++
      }
      else {
        stats.betweenContacts++
      }
    }
    stats.softImpulse = Math.max(stats.softImpulse, impulse)
  }
  const { world, member, ensure, live } = spatialWorld(options, {
    start() {
      stats.selfContacts = stats.betweenContacts = stats.softImpulse = 0
      sweep.resetStats()
      joints.clearEvents()
    },
    begin(tick) {
      step = tick
      joints.begin(tick)
    },
    disabled: joints.disabled,
    added(b, spec) {
      if (continuous || (spec as ContinuousHullSpec | ContinuousMeshSpec).continuous) {
        sweep.enable(b)
      }
    },
    detach(b, permanent) {
      if (permanent) {
        sweep.remove(b)
      }
      joints.detach(b, permanent)
      forces?.detach(b, permanent)
    },
    attached(state, spec) {
      const self = (spec as CollidingSoftSpec).selfCollision === true
      if (self || softCollisions) {
        pairs.attach(state, spec.tetrahedra, spec.radius, spec.friction ?? 0.2, spec.restitution ?? 0, self)
      }
    },
    dropped: pairs.detach,
    advance(items, dt, move, respond) {
      forces?.beforeMove?.(items, dt, joints.disabled)
      sweep.advance(items, dt, move, respond, step)
    },
    solve(dt, pass) {
      joints.solve(dt, pass)
      first = pass === 0
      pairs.solve(softCollisions, note)
    },
    finish: forces?.finish,
    reset() {
      joints.reset()
      forces?.reset()
    },
    clear() {
      sweep.clear()
      pairs.clear()
      joints.clear()
      forces?.clear()
    },
  })
  const advanced = Object.assign(world, {
    addHull: world.addHull as (input: ContinuousHullSpec) => SpatialBody3D,
    addMesh: world.addMesh as (input: ContinuousMeshSpec) => SpatialBody3D,
    addSoftBody: world.addSoftBody as (input: CollidingSoftSpec) => ReturnType<typeof world.addSoftBody>,
    addJoint(a: SpatialBody3D, b: SpatialBody3D, spec: SpatialJointOptions) {
      return joints.add(member(a), member(b), spec)
    },
    removeJoint: joints.remove,
    jointBreaks: joints.breaks,
    impacts: sweep.events,
    constraints: {
      get joints() {
        return joints.size
      },
      get selfContacts() {
        return stats.selfContacts
      },
      get betweenContacts() {
        return stats.betweenContacts
      },
      get softImpulse() {
        return stats.softImpulse
      },
      get limited() {
        return sweep.limited
      },
    },
  })
  return { world: advanced, member, ensure, live }
}

/** 高级物理在原三维世界的固定子步内运行；不创建第二个模拟时钟。 */
export function createAdvancedWorld3D(options: AdvancedWorldOptions3D = {}) {
  return advancedSpace(options).world
}
