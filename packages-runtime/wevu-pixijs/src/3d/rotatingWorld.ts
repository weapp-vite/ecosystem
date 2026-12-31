import type { Coupling3D, RigidWorldOptions3D, Sweep } from './rigidWorld'
import type { Contact, Rotating, RotatingBody3D, RotatingBodyOptions3D, XYZ } from './rotationTypes'
import type { SleepOptions3D } from './sleep3D'
import { createAngularSolver } from './angular'
import { createObbContact } from './obb'
import { body, makeWorld, vector } from './rigidWorld'
import { createSleep3D } from './sleep3D'

function zero(): XYZ {
  return [0, 0, 0]
}

export type RotatingWorldOptions3D = RigidWorldOptions3D & {
  sleep?: boolean | SleepOptions3D
  /** 法向接近速度不超过此值时不反弹。启用休眠默认使用一步重力增速，否则默认 0。 */
  bounceThreshold?: number
}

export interface JointHooks {
  coupling?: Coupling3D
  solve?: (dt: number, pass: number) => boolean
  disabled: (a: Rotating, b: Rotating) => boolean
  moved?: (body: Rotating) => void
}

export function rotatingWorld(options: RotatingWorldOptions3D, constraints?: JointHooks, sweep?: Sweep<Rotating>) {
  const sleep = options.sleep && createSleep3D(options.sleep === true ? {} : options.sleep, vector(options.gravity ?? zero()))
  const threshold = options.bounceThreshold ?? (sleep && options.gravity ? Math.hypot(...options.gravity) * (options.step ?? 1 / 60) : 0)
  if (!(threshold >= 0 && Number.isFinite(threshold))) {
    throw new RangeError('Invalid bounce threshold')
  }
  const solver = createAngularSolver(threshold)
  const detect = createObbContact()
  const hit: Contact = { normal: zero(), point: zero(), points: Array.from({ length: 9 }, zero), count: 0 }
  const scratch = zero()
  const at = zero()
  function create(input: RotatingBodyOptions3D): Rotating {
    const base = body(input)
    const inertia = zero()
    const inverseInertia = zero()
    const angularVelocity = vector(input.angularVelocity ?? zero())
    if (base.inverse) {
      const mass = input.mass ?? 1
      const h = base.halfSize
      for (let k = 0; k < 3; k++) {
        const value = base.radius
          ? 0.4 * mass * base.radius ** 2
          : mass / 3 * (h[(k + 1) % 3]! ** 2 + h[(k + 2) % 3]! ** 2)
        if (!Number.isFinite(value) || !Number.isFinite(1 / value)) {
          throw new RangeError('Invalid inertia')
        }
        inertia[k] = value
        inverseInertia[k] = 1 / value
      }
    }
    else {
      angularVelocity.fill(0)
    }
    const b: Rotating = {
      ...base,
      sleeping: false,
      parent: undefined,
      supported: false,
      idle: 0,
      rotation: vector(input.rotation ?? zero()),
      angularVelocity,
      angularMomentum: zero(),
      axes: [zero(), zero(), zero()],
      extent: zero(),
      inertia,
      inverseInertia,
    }
    solver.orient(b)
    return b
  }
  const { world, member, bodies, members, resetStats } = makeWorld<RotatingBody3D, Rotating, RotatingBodyOptions3D>(
    sleep ? { ...options, iterations: options.iterations ?? 16 } : options,
    create,
    (a, b) => constraints?.disabled(a, b) ? -1 : detect(a, b, hit),
    (a, b, depth) => {
      if (sleep) {
        sleep.connect(a, b, bodies, hit.normal)
      }
      return solver.solve(a, b, hit, depth)
    },
    solver.integrate,
    sleep ? sleep.finish : undefined,
    constraints && ((dt, pass) => constraints.solve!(dt, pass)),
    sweep,
    constraints?.coupling,
  )
  function wake(b: Rotating) {
    if (!sleep) {
      return
    }
    if (b.inverse) {
      sleep.wake(b, bodies)
    }
    else {
      constraints?.moved?.(b)
      for (const other of bodies) {
        if (other.sleeping && detect(b, other, hit) >= 0) {
          sleep.wake(other, bodies)
        }
      }
    }
  }
  const api = {
    ...world,
    intersects(a: RotatingBody3D, b: RotatingBody3D) {
      return detect(member(a), member(b), hit) >= 0
    },
    add(input: RotatingBodyOptions3D) {
      const b = world.add(input)
      if (sleep && !member(b).inverse) {
        wake(member(b))
      }
      return b
    },
    remove(value: RotatingBody3D) {
      if (!sleep) {
        return world.remove(value)
      }
      const b = members.get(value)
      if (b) {
        wake(b)
      }
      return world.remove(value)
    },
    wake(value: RotatingBody3D) {
      wake(member(value))
    },
    move(value: RotatingBody3D, position: Readonly<XYZ>) {
      const b = member(value)
      vector(position, scratch)
      wake(b)
      world.move(value, scratch)
      if (!b.inverse) {
        wake(b)
      }
    },
    setVelocity(value: RotatingBody3D, velocity: Readonly<XYZ>) {
      world.setVelocity(value, velocity)
      const b = member(value)
      if (b.inverse) {
        wake(b)
      }
    },
    get size() {
      return world.size
    },
    setRotation(value: RotatingBody3D, rotation: Readonly<XYZ>) {
      const b = member(value, true)
      vector(rotation, scratch)
      wake(b)
      vector(scratch, b.rotation)
      solver.orient(b)
      if (!b.inverse) {
        wake(b)
      }
    },
    setAngularVelocity(value: RotatingBody3D, velocity: Readonly<XYZ>) {
      const b = member(value)
      if (b.inverse) {
        vector(velocity, b.angularVelocity)
        solver.spin(b)
        wake(b)
      }
    },
    impulse(value: RotatingBody3D, impulse: Readonly<XYZ>, point?: Readonly<XYZ>) {
      const b = member(value)
      solver.impulse(b, vector(impulse, scratch), point && vector(point, at))
      if (b.inverse) {
        wake(b)
      }
    },
  }
  function connect(a: Rotating, b: Rotating) {
    if (sleep) {
      sleep.connect(a, b, bodies)
    }
  }
  return { api, member, connect, solver, create, detect, hit, resetStats }
}

/** 启用旋转的离散刚体世界。角速度、冲量和施力点均为世界坐标。 */
export function createRotatingWorld3D(options: RotatingWorldOptions3D = {}) {
  return rotatingWorld(options).api
}
