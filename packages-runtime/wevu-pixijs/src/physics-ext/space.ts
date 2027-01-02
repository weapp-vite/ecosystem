import type { XYZ } from '../3d/rotationTypes'
import type { FixedStepOptions } from '../gameFixedStep'
import type { Vector } from '../studio/dynamics/geometry'
import type { SoftBody3D } from '../studio/particles'
import type { SoftPatch, Touch3D } from './response'
import type { SpatialSoftSpec } from './softContact'
import type { MeshSpec3D, SolidSpec3D, SpatialBody3D, SpatialState } from './spatialBody'
import { add, difference, dot, set } from '../3d/rigidMath'
import { createFixedStep } from '../gameFixedStep'
import { checkVector } from '../studio/dynamics/geometry'
import { createMovingMesh3D } from './movingMesh'
import { contact, contactSolver, meshPairQuery } from './response'
import { fragmentSolids } from './rupture'
import { softGroup } from './softContact'
import { coefficient, copy, spatialBody, spin, syncShape, turner, xyz } from './spatialBody'

export type SpatialSoftBody = Omit<SoftBody3D, 'advance' | 'reset'>
export interface ExtendedWorldOptions3D extends FixedStepOptions {
  gravity?: Vector
  iterations?: number
  bounceThreshold?: number
  fragmentLifetime?: number
  maxFragments?: number
}
export interface SpatialImpact {
  readonly a: SpatialBody3D | SpatialSoftBody
  readonly b: SpatialBody3D
  readonly normal: Vector
  readonly point: Vector
  readonly impulse: number
  readonly triangle?: number
  readonly cell: boolean
}
export interface SpatialFracture {
  readonly original: SpatialBody3D
  readonly fragments: readonly SpatialBody3D[]
  readonly impulse: number
}
function replaceMesh(b: SpatialState, mesh: ReturnType<typeof createMovingMesh3D>) {
  b.mesh = mesh
  b.local = mesh.vertices
  b.radius = Math.sqrt(b.local.reduce((n, v) => Math.max(n, dot(v, v)), 0))
  syncShape(b)
}
function snapshot(b: SpatialState) {
  const position = copy(b.position)
  const velocity = copy(b.velocity)
  const angular = copy(b.angularVelocity)
  const frame = b.axes.map(copy)
  const mesh = b.mesh
  return () => {
    set(b.position, ...position)
    set(b.velocity, ...velocity)
    set(b.angularVelocity, ...angular)
    for (let j = 0; j < 3; j++) {
      set(b.axes[j]!, ...frame[j]!)
    }
    spin(b)
    if (mesh && b.mesh !== mesh) {
      replaceMesh(b, mesh)
    }
    else {
      syncShape(b)
    }
  }
}
/** 高级入口在固定子步内挂接扫掠和约束；基础入口不引入扩展求解器。 */
export interface SpatialHooks {
  start: () => void
  begin: (tick: number) => void
  finish?: () => void
  disabled: (a: SpatialState, b: SpatialState) => boolean
  advance: (
    items: SpatialState[],
    dt: number,
    move: (dt: number, sweeping?: boolean) => void,
    respond: (a: SpatialState, b: SpatialState, hit: Touch3D) => number,
  ) => void
  solve: (dt: number, pass: number) => void
  added: (b: SpatialState, spec: MeshSpec3D | SolidSpec3D) => void
  attached: (s: ReturnType<typeof softGroup>['state'], spec: SpatialSoftSpec) => void
  dropped: (s: ReturnType<typeof softGroup>['state']) => void
  detach: (b: SpatialState, permanent: boolean) => void
  reset: () => void
  clear: () => void
}
export function spatialWorld(options: ExtendedWorldOptions3D, hooks?: SpatialHooks) {
  const { step = 1 / 120, iterations = 4, maxFragments = 128, fragmentLifetime = 6, bounceThreshold = 0.15 } = options
  if (
    !Number.isSafeInteger(iterations)
    || iterations < 1
    || iterations > 32
    || !Number.isSafeInteger(maxFragments)
    || maxFragments < 0
    || !coefficient(fragmentLifetime)
  ) {
    throw new RangeError('Invalid spatial solver options')
  }
  const gravity = copy(options.gravity ?? [0, -9.81, 0])
  const turn = turner()
  const solver = contactSolver(coefficient(bounceThreshold))
  const meshPair = meshPairQuery()
  const live = new Set<SpatialState>()
  const initial = new Map<SpatialState, () => void>()
  const groups = new Map<SpatialSoftBody, { state: ReturnType<typeof softGroup>['state'], visit: (b: SpatialState) => void }>()
  const ordered: SpatialState[] = []
  const pending = new Map<SpatialState, { impulse: number, point: XYZ }>()
  const fractures: SpatialFracture[] = []
  const stats = { steps: 0, contacts: 0, meshContacts: 0, softContacts: 0, cellContacts: 0, blocked: 0, peakImpulse: 0 }
  const offset = xyz()
  let tick = 0
  let fragmentCount = 0
  let disposed = false
  let firstPass = false
  let strongest: SpatialImpact | undefined
  function ensure() {
    if (disposed) {
      throw new Error('3D physics world disposed')
    }
  }
  function member(value: SpatialBody3D) {
    ensure()
    const b = value as SpatialState
    if (!live.has(b)) {
      throw new Error('Unknown spatial body')
    }
    return b
  }
  function start() {
    ensure()
    stats.steps = stats.contacts = stats.meshContacts = stats.softContacts = stats.cellContacts = stats.blocked = stats.peakImpulse = 0
    strongest = undefined
    fractures.length = 0
    hooks?.start()
  }
  function register(spec: MeshSpec3D | SolidSpec3D): SpatialBody3D {
    ensure()
    const b = spatialBody(spec)
    hooks?.added(b, spec)
    initial.set(b, snapshot(b))
    live.add(b)
    return b
  }
  function split(b: SpatialState, point: Vector, impulse: number, speed = b.speed): readonly SpatialBody3D[] {
    const shards = fragmentSolids(b, point, speed, maxFragments - fragmentCount, tick + Math.ceil(fragmentLifetime / step))
    if (!shards.length) {
      stats.blocked++
      return shards
    }
    live.delete(b)
    hooks?.detach(b, false)
    for (const child of shards) {
      live.add(child)
    }
    fragmentCount += shards.length
    fractures.push({ original: b, fragments: shards, impulse })
    return shards
  }
  function queue(b: SpatialState, hit: Touch3D, impulse: number) {
    if (impulse >= b.threshold && impulse > (pending.get(b)?.impulse ?? 0)) {
      pending.set(b, { impulse, point: copy(hit.point) })
    }
  }
  function record(a: SpatialBody3D | SpatialSoftBody, b: SpatialState, hit: Touch3D, impulse: number, cell: boolean) {
    if (!strongest || impulse > stats.peakImpulse) {
      stats.peakImpulse = impulse
      strongest = { a, b, impulse, normal: hit.normal, point: hit.point, triangle: hit.triangle, cell }
    }
    queue(b, hit, impulse)
  }
  function respondPair(a: SpatialState, b: SpatialState, hit: Touch3D) {
    const j = solver.solve(a, b, hit)
    queue(a, hit, j)
    record(a, b, hit, j, false)
    return j
  }
  function pair(a: SpatialState, b: SpatialState) {
    if ((!a.inverse && !b.inverse) || hooks?.disabled(a, b)) {
      return
    }
    difference(offset, a.position, b.position)
    if (dot(offset, offset) > (a.radius + b.radius + 1e-9) ** 2) {
      return
    }
    if (a.mesh && (!b.mesh || b.indices.length < a.indices.length)) {
      const temp = a
      a = b
      b = temp
    }
    const hit = a.shape ? contact(a.shape, b) : meshPair(a, b)
    if (!hit) {
      return
    }
    if (firstPass) {
      stats.contacts++
      if (b.mesh) {
        stats.meshContacts++
      }
    }
    respondPair(a, b, hit)
  }
  function move(dt: number, sweeping = false) {
    for (const b of ordered) {
      if (b.inverse || dot(b.velocity, b.velocity) || dot(b.angularVelocity, b.angularVelocity)) {
        add(b.position, b.velocity, dt)
        turn(b, dt, sweeping)
        syncShape(b)
      }
    }
  }
  function integrate(dt: number) {
    tick++
    hooks?.begin(tick)
    stats.steps++
    for (const group of groups.values()) {
      group.state.step()
    }
    ordered.length = 0
    for (const b of live) {
      if (tick >= b.expires) {
        live.delete(b)
        hooks?.detach(b, true)
        fragmentCount--
        continue
      }
      const old = b.previousPose
      if (old) {
        set(old.center, ...b.position)
        for (let i = 0; i < 3; i++) {
          set(old.frame[i]!, ...b.axes[i]!)
        }
      }
      if (b.inverse) {
        add(b.velocity, gravity, dt)
      }
      ordered.push(b)
    }
    if (hooks) {
      hooks.advance(ordered, dt, move, respondPair)
    }
    else {
      move(dt)
    }
    for (let pass = 0; pass < iterations; pass++) {
      firstPass = !pass
      hooks?.solve(dt, pass)
      for (let i = 0; i < ordered.length; i++) {
        for (let j = i + 1; j < ordered.length; j++) {
          pair(ordered[i]!, ordered[j]!)
        }
      }
      for (const group of groups.values()) {
        for (const body of ordered) {
          group.visit(body)
        }
      }
    }
    for (const [b, rupture] of pending) {
      split(b, rupture.point, rupture.impulse)
    }
    pending.clear()
    ordered.length = 0
    hooks?.finish?.()
  }
  const clock = createFixedStep(integrate, { step, maxSteps: options.maxSteps })
  function addSoftBody(spec: SpatialSoftSpec): SpatialSoftBody {
    ensure()
    const group = softGroup(spec, gravity, step)
    const body = group.state.view
    function respond(patch: SoftPatch, b: SpatialState, hit: Touch3D, cell: boolean) {
      if (firstPass) {
        stats.softContacts++
        if (cell) {
          stats.cellContacts++
        }
        if (b.mesh) {
          stats.meshContacts++
        }
      }
      record(body, b, hit, solver.solve(patch, b, hit), cell)
    }
    hooks?.attached(group.state, spec)
    groups.set(body, { state: group.state, visit: b => group.visit(b, respond) })
    return body
  }
  function clear() {
    hooks?.clear()
    live.clear()
    groups.clear()
    initial.clear()
    pending.clear()
    ordered.length = 0
    clock.reset()
    tick = fragmentCount = 0
    if (!disposed) {
      start()
    }
  }
  const world = {
    get tick() {
      return tick
    },
    get size() {
      return live.size
    },
    get softCount() {
      return groups.size
    },
    get fragmentCount() {
      return fragmentCount
    },
    stats: stats as Readonly<typeof stats>,
    fractures: fractures as readonly SpatialFracture[],
    get strongest() {
      return strongest
    },
    bodies: (): IterableIterator<SpatialBody3D> => live.values(),
    addHull: (input: SolidSpec3D) => register(input),
    addMesh: (input: MeshSpec3D) => register(input),
    addSoftBody,
    impulse(value: SpatialBody3D, j: Vector, point?: Vector) {
      const b = member(value)
      checkVector(j)
      if (point) {
        checkVector(point)
      }
      solver.impulse(b, j, point)
    },
    setVelocity(value: SpatialBody3D, velocity: Vector, angular: Vector = value.angularVelocity) {
      const b = member(value)
      checkVector(velocity)
      checkVector(angular)
      if (!b.inverse && !b.mesh) {
        throw new Error('Cannot animate a fixed hull')
      }
      const [x, y, z] = angular
      set(b.velocity, ...velocity)
      set(b.angularVelocity, x, y, z)
      spin(b)
    },
    /** 同一拓扑的网格在步间更新形状，重建本地索引；速度仍由刚体运动给出。 */
    updateMesh(value: SpatialBody3D, positions: ArrayLike<number>) {
      const b = member(value)
      if (!b.mesh || positions.length !== 3 * b.local.length) {
        throw new RangeError('Expected matching mesh vertices')
      }
      replaceMesh(b, createMovingMesh3D(positions, b.indices))
    },
    shatter(value: SpatialBody3D, point: Vector = value.position, speed?: number) {
      return split(member(value), point, 0, speed)
    },
    removeSoftBody(body: SpatialSoftBody) {
      const group = groups.get(body)
      if (!group) {
        return false
      }
      hooks?.dropped(group.state)
      return groups.delete(body)
    },
    remove(value: SpatialBody3D) {
      const b = value as SpatialState
      if (initial.delete(b)) {
        hooks?.detach(b, true)
        live.delete(b)
        for (const fragment of live) {
          if (fragment.parent === b) {
            live.delete(fragment)
            hooks?.detach(fragment, true)
            fragmentCount--
          }
        }
        return true
      }
      if (!live.delete(b)) {
        return false
      }
      hooks?.detach(b, true)
      fragmentCount--
      return true
    },
    step() {
      start()
      clock.reset()
      integrate(step)
    },
    advance(seconds: number) {
      coefficient(seconds)
      start()
      return clock.advance(seconds)
    },
    reset() {
      start()
      clock.reset()
      live.clear()
      tick = fragmentCount = 0
      pending.clear()
      ordered.length = 0
      for (const [body, restore] of initial) {
        restore()
        live.add(body)
      }
      hooks?.reset()
      for (const group of groups.values()) {
        group.state.reset()
      }
    },
    clear,
    dispose() {
      clear()
      disposed = true
    },
  }
  return { world, member, ensure, live: live as ReadonlySet<SpatialState> }
}

/** 独立三维求解世界，Y 朝上。刚体、运动网格、可变形四面体按同一固定步推进。 */
export function createExtendedWorld3D(options: ExtendedWorldOptions3D = {}) {
  return spatialWorld(options).world
}
