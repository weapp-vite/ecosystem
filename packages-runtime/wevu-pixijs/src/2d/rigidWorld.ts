import type { FixedStepOptions } from '../gameFixedStep'
import type { PhysicsBounds2D } from './physics'
import type { ContactListener2D } from './rigidContacts'
import type { Joint, Joint2D, JointOptions2D } from './rigidJoints'
import type { rotatingCcd2D } from './rigidRotation'
import type { CollisionFilter2D, Manifold, Rigid, RigidBody2D, RigidBodyOptions } from './rigidTypes'
import { createFixedStep } from '../gameFixedStep'
import { cachedGrid } from './rigidCache'
import { contactTracker } from './rigidContacts'
import { collide, rayBody, resolveContact } from './rigidGeometry'
import { rigidGrid } from './rigidGrid'
import { makeJoint, solveJoint } from './rigidJoints'
import { accepts, createMotion, wake } from './rigidMotion'
import { profileIndex } from './rigidProfile'
import { bits, finite, makeBody, nonnegative, orient, sleepNext } from './rigidTypes'

export type { RigidCacheStats } from './rigidCache'
export type { ContactListener2D, ContactPhase2D } from './rigidContacts'
export type { Joint2D, JointOptions2D } from './rigidJoints'
export type { RigidPassProfile } from './rigidProfile'
export type { CollisionFilter2D, RigidBody2D, RigidBodyOptions } from './rigidTypes'

export interface RigidWorldOptions extends FixedStepOptions {
  gravityX?: number
  gravityY?: number
  iterations?: number
  bounceThreshold?: number
  /** 传入 rotatingCcd2D 后，子弹的连续碰撞检测同时推进平移和旋转。 */
  rotatingCcd?: typeof rotatingCcd2D
  /** 默认关闭。线速度及角速度连续低于阈值达到指定秒数后休眠。 */
  sleep?: boolean | { speed?: number, angularSpeed?: number, delay?: number }
  /** 每个固定步结束时按添加顺序报告接触对；删除和清空静默解绑。 */
  onContact?: ContactListener2D
}

export interface RayHit2D {
  body: RigidBody2D
  x: number
  y: number
  nx: number
  ny: number
  fraction: number
}

export interface RigidWorld2D {
  readonly size: number
  /** 最近一次 advance 的子步与离散首轮计数，不含连续扫掠命中。 */
  readonly stats: { readonly steps: number, readonly candidatePairs: number, readonly contacts: number }
  add: (options: RigidBodyOptions) => RigidBody2D
  remove: (body: RigidBody2D) => boolean
  clear: () => void
  advance: (seconds: number) => number
  move: (body: RigidBody2D, x: number, y: number) => void
  setAngle: (body: RigidBody2D, angle: number) => void
  setVelocity: (body: RigidBody2D, vx: number, vy: number) => void
  setAngularVelocity: (body: RigidBody2D, radiansPerSecond: number) => void
  /** 可选施力点为世界坐标，默认在质心。 */
  impulse: (body: RigidBody2D, x: number, y: number, point?: { x: number, y: number }) => void
  setFilter: (body: RigidBody2D, filter: CollisionFilter2D) => void
  wake: (body: RigidBody2D) => void
  intersects: (a: RigidBody2D, b: RigidBody2D) => boolean
  query: (bounds: PhysicsBounds2D, out?: RigidBody2D[]) => RigidBody2D[]
  /** 从起点至终点的最近命中，默认包含传感器。 */
  raycast: (x: number, y: number, endX: number, endY: number, filter?: { mask?: number, includeSensors?: boolean }) => RayHit2D | undefined
  addJoint: (a: RigidBody2D, b: RigidBody2D, options: JointOptions2D) => Joint2D
  removeJoint: (joint: Joint2D) => boolean
}

function byLeft(a: Rigid, b: Rigid) {
  return (a.x - a.halfX) - (b.x - b.halfX)
}

function active(body: Rigid) {
  return body.inverse && !body.sleeping
}

/** 独立于轻量批绘世界的旋转刚体、事件和约束求解器。角度单位为弧度，时间单位为秒。 */
function createWorld(options: RigidWorldOptions, grid?: {
  rebuild: (list: Rigid[], visit?: (a: Rigid, b: Rigid) => Manifold | undefined, pass?: number, joints?: number) => void
  ray: ReturnType<typeof rigidGrid>['ray']
}, gridThreshold = 0, contact = collide): RigidWorld2D {
  let stale = true
  let rested = false
  const gravityX = finite(options.gravityX ?? 0)
  const gravityY = finite(options.gravityY ?? 0)
  const threshold = nonnegative(options.bounceThreshold ?? 0)
  const iterations = options.iterations ?? 4
  if (!Number.isSafeInteger(iterations) || iterations <= 0) {
    throw new RangeError('Expected a positive iteration count')
  }
  const sleep = typeof options.sleep === 'object' ? options.sleep : undefined
  const allowSleep = !!options.sleep
  const speedSquared = nonnegative(sleep?.speed ?? 0.1) ** 2
  const angularSpeed = nonnegative(sleep?.angularSpeed ?? 0.01)
  const delay = nonnegative(sleep?.delay ?? 0.5)
  const pairs = options.onContact && contactTracker(options.onContact)
  const bodies: Rigid[] = []
  const stats = { steps: 0, candidatePairs: 0, contacts: 0 }
  const bullets: Rigid[] = []
  const joints = new Set<Joint>()
  const members = new Set<RigidBody2D>()
  const rotation = options.rotatingCcd
  const motion = createMotion(bodies, bullets, threshold, pairs?.touch, rotation)
  const hit: Manifold = { nx: 0, ny: 0, depth: 0, x: 0, y: 0 }
  const area = makeBody({ shape: 'box', width: 1, height: 1, x: 0, y: 0 }, 0)
  let serial = 0

  function owned(body: RigidBody2D) {
    if (!members.has(body)) {
      throw new Error('Body does not belong to this world')
    }
    return body as Rigid
  }

  function disturb(body: Rigid) {
    stale = true
    rested = false
    wake(body)
    if (!allowSleep) {
      return
    }
    // 必须在移动或移除旧支撑之前唤醒邻居，不能只检查新位置。
    for (const other of bodies) {
      if (!body.sensor && other.sleeping && Math.abs(other.x - body.x) <= body.halfX + other.halfX + 1e-7
        && Math.abs(other.y - body.y) <= body.halfY + other.halfY + 1e-7) {
        wake(other)
      }
    }
    for (const joint of joints) {
      if (joint.a === body || joint.b === body) {
        wake(joint.a)
        wake(joint.b)
      }
    }
  }

  function removeJoint(handle: Joint2D) {
    const joint = handle as Joint
    if (!joints.delete(joint)) {
      return false
    }
    wake(joint.a)
    wake(joint.b)
    return true
  }

  // 每步按接触和关节重建休眠组。排序改变数组顺序，组内使用本步固定的下标。
  let parents = new Int32Array(0)
  function root(index: number) {
    while (parents[index]! >= 0) {
      const parent = parents[index]!
      if (parents[parent]! >= 0) {
        parents[index] = parents[parent]!
      }
      index = parent
    }
    return index
  }

  function connect(a: Rigid, b: Rigid) {
    if (!a.inverse || !b.inverse) {
      return
    }
    const left = root(a.island)
    const right = root(b.island)
    if (left !== right) {
      parents[right] = left
    }
  }

  let first = false
  let changed = false
  function visit(a: Rigid, b: Rigid) {
    const idle = allowSleep && !active(a) && !active(b)
    if (!accepts(a, b) || (!pairs && idle)) {
      return
    }
    if (first) {
      stats.candidatePairs++
    }
    if (Math.abs(b.x - a.x) > a.halfX + b.halfX || Math.abs(b.y - a.y) > a.halfY + b.halfY || !contact(a, b, hit)) {
      return
    }
    if (first) {
      stats.contacts++
    }
    pairs?.touch(a, b)
    if (a.sensor || b.sensor || idle) {
      return
    }
    if (allowSleep) {
      connect(a, b)
    }
    if (a.sleeping) {
      wake(a)
    }
    if (b.sleeping) {
      wake(b)
    }
    if (resolveContact(a, b, hit, threshold)) {
      changed = true
      return hit
    }
  }

  function solve(dt: number, pass: number) {
    for (const joint of joints) {
      const { a, b } = joint
      if (allowSleep && !pass) {
        connect(a, b)
      }
      if (active(a) || active(b)) {
        if (a.sleeping) {
          wake(a)
        }
        if (b.sleeping) {
          wake(b)
        }
        solveJoint(joint, dt, pass)
      }
    }
    first = pass === 0
    changed = false
    if (grid && bodies.length >= gridThreshold) {
      grid.rebuild(bodies, visit, pass, joints.size)
      stale = changed
    }
    else {
      stale = true
      bodies.sort(byLeft)
      for (let i = 0; i < bodies.length; i++) {
        const a = bodies[i]!
        for (let j = i + 1; j < bodies.length; j++) {
          const b = bodies[j]!
          if (b.x - b.halfX > a.x + a.halfX) {
            break
          }
          visit(a, b)
        }
      }
    }
    return changed || joints.size > 0
  }

  function step(dt: number) {
    stats.steps++
    if (allowSleep) {
      if (parents.length < bodies.length) {
        parents = new Int32Array(bodies.length * 2)
      }
      parents.fill(-1, 0, bodies.length)
      for (let i = 0; i < bodies.length; i++) {
        bodies[i]!.island = i
      }
    }
    let moving = false
    for (const b of bodies) {
      if (active(b)) {
        moving = true
        b.vx += gravityX * dt
        b.vy += gravityY * dt
        if (!rotation && b.angularVelocity) {
          orient(b, b.angle + b.angularVelocity * dt)
        }
      }
    }
    // 刚休眠时仍要完成一次接触核对，防止瞬时接触被永久当作 stay。
    if (allowSleep && !moving && rested) {
      pairs?.flush(true)
      return
    }
    rested = allowSleep && !moving
    motion(dt)
    for (let pass = 0; pass < iterations; pass++) {
      if (!solve(dt, pass)) {
        break
      }
    }
    if (allowSleep) {
      for (const b of bodies) {
        if (!active(b) || b.sensor) {
          continue
        }
        const moving = b.vx * b.vx + b.vy * b.vy > speedSquared || Math.abs(b.angularVelocity) > angularSpeed
        b.idle = moving ? 0 : b.idle + dt
        if (moving || b.idle < delay) {
          parents[root(b.island)] = -2
        }
      }
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i]!
        if (!active(b) || b.sensor) {
          continue
        }
        const group = root(b.island)
        const state = parents[group]!
        if (state === -2) {
          continue
        }
        // -1 尚无成员，-2 仍活跃，更小的负数编码首个休眠成员在排序后的下标。
        if (state === -1) {
          parents[group] = -3 - i
          b[sleepNext] = b
        }
        else {
          const head = bodies[-3 - state]!
          b[sleepNext] = head[sleepNext]
          head[sleepNext] = b
        }
        b.sleeping = true
        b.vx = b.vy = b.angularVelocity = 0
      }
    }
    pairs?.flush()
  }
  function resetStats() {
    stats.steps = stats.candidatePairs = stats.contacts = 0
  }

  const clock = createFixedStep(step, options)
  return {
    get size() { return bodies.length },
    stats,
    advance(seconds) {
      resetStats()
      return clock.advance(seconds)
    },
    add(input) {
      const b = makeBody(input, ++serial)
      if (!b.inverse && allowSleep && !b.sensor) {
        disturb(b)
      }
      stale = true
      rested = false
      bodies.push(b)
      members.add(b)
      if (b.bullet) {
        bullets.push(b)
      }
      return b
    },
    remove(body) {
      if (!members.delete(body)) {
        return false
      }
      const b = body as Rigid
      disturb(b)
      bodies.splice(bodies.indexOf(b), 1)
      if (b.bullet) {
        bullets.splice(bullets.indexOf(b), 1)
      }
      for (const joint of joints) {
        if (joint.a === b || joint.b === b) {
          removeJoint(joint)
        }
      }
      pairs?.remove(b)
      return true
    },
    clear() {
      clock.reset()
      resetStats()
      pairs?.clear()
      joints.clear()
      stale = true
      rested = false
      members.clear()
      if (allowSleep) {
        for (const body of bodies) {
          body[sleepNext] = undefined
        }
      }
      bullets.length = bodies.length = serial = 0
    },
    wake(body) {
      disturb(owned(body))
    },
    move(body, x, y) {
      const b = owned(body)
      finite(x)
      finite(y)
      disturb(b)
      b.x = x
      b.y = y
      disturb(b)
    },
    setAngle(body, angle) {
      const b = owned(body)
      finite(angle)
      disturb(b)
      orient(b, angle)
      disturb(b)
    },
    setVelocity(body, vx, vy) {
      const b = owned(body)
      finite(vx)
      finite(vy)
      if (b.inverse) {
        wake(b)
        b.vx = vx
        b.vy = vy
      }
    },
    setAngularVelocity(body, speed) {
      const b = owned(body)
      finite(speed)
      if (b.inertiaInverse) {
        wake(b)
        b.angularVelocity = speed
      }
    },
    impulse(body, x, y, point) {
      const b = owned(body)
      finite(x)
      finite(y)
      const torque = point ? (finite(point.x) - b.x) * y - (finite(point.y) - b.y) * x : 0
      if (b.inverse && (x || y)) {
        wake(b)
        b.vx += x * b.inverse
        b.vy += y * b.inverse
        b.angularVelocity += torque * b.inertiaInverse
      }
    },
    setFilter(body, filter) {
      const b = owned(body)
      const category = bits(filter.category ?? b.category)
      const mask = bits(filter.mask ?? b.mask)
      disturb(b)
      b.category = category
      b.mask = mask
    },
    intersects(a, b) {
      return collide(owned(a), owned(b), hit)
    },
    query({ x, y, width, height }, out = []) {
      area.width = nonnegative(width)
      area.height = nonnegative(height)
      area.halfX = width / 2
      area.halfY = height / 2
      area.x = finite(x) + area.halfX
      area.y = finite(y) + area.halfY
      out.length = 0
      for (const b of bodies) {
        if (collide(area, b, hit)) {
          out.push(b)
        }
      }
      return out
    },
    raycast(x, y, endX, endY, filter) {
      const dx = finite(endX) - finite(x)
      const dy = finite(endY) - finite(y)
      const mask = bits(filter?.mask ?? -1)
      let fraction = Infinity
      let body: Rigid | undefined
      let nx = 0
      let ny = 0
      function test(b: Rigid) {
        if (!(mask & b.category) || (b.sensor && filter?.includeSensors === false)) {
          return fraction
        }
        const t = rayBody(b, x, y, dx, dy, hit)
        if (t < fraction || (t === fraction && body && b.id < body.id)) {
          fraction = t
          body = b
          nx = hit.nx
          ny = hit.ny
        }
        return fraction
      }
      if (grid) {
        if (stale) {
          grid.rebuild(bodies)
          stale = false
        }
        grid.ray(bodies, x, y, dx, dy, test)
      }
      else {
        for (const b of bodies) {
          test(b)
        }
      }
      return body && { body, fraction, x: x + dx * fraction, y: y + dy * fraction, nx, ny }
    },
    addJoint(a, b, spec) {
      const joint = makeJoint(owned(a), owned(b), spec)
      joints.add(joint)
      wake(joint.a)
      wake(joint.b)
      return joint
    },
    removeJoint,
  }
}

/** 默认沿世界 X 轴扫描，适合物体数较少或尺寸差异很大的场景。 */
export function createRigidWorld2D(options: RigidWorldOptions = {}): RigidWorld2D {
  return createWorld(options)
}

/** 按旋转后的世界包围盒建网格，格宽建议略大于常用物体的对角线。 */
export function createGridRigidWorld2D(options: RigidWorldOptions & { cellSize: number }): RigidWorld2D {
  return createWorld(options, rigidGrid(options.cellSize))
}

/** 在单个固定步内复用保守候选。padding 是每侧允许的位移，默认格宽的 15%。 */
export function createCachedRigidWorld2D(options: RigidWorldOptions & { cellSize: number, padding?: number }) {
  const grid = cachedGrid(options.cellSize, options.padding ?? options.cellSize * 0.15)
  const world = createWorld(options, grid, 0, grid.contact)
  const clear = world.clear
  return Object.assign(world, {
    cache: grid.stats,
    clear() {
      clear()
      grid.reset()
    },
  })
}

/** 小场景用扫描，达到阈值后用网格。阈值统计所有刚体，射线始终使用网格。 */
export function createAdaptiveRigidWorld2D(options: RigidWorldOptions & { cellSize: number, gridThreshold?: number }) {
  const limit = options.gridThreshold ?? 256
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new RangeError('Invalid rigid grid threshold')
  }
  const world = createWorld(options, rigidGrid(options.cellSize), limit)
  return Object.assign(world, {
    strategy: (): 'scan' | 'grid' => world.size < limit ? 'scan' : 'grid',
  })
}

/** 网格专项诊断。profileStep 推进一个固定步并累计分轮回放；普通 advance 不采样。 */
export function createProfiledRigidWorld2D(options: RigidWorldOptions & { cellSize: number, now: () => number }) {
  const probe = profileIndex(options.cellSize, options.bounceThreshold ?? 0, options.now, !!options.onContact)
  const step = options.step ?? 1 / 60
  const world = createWorld(options, probe.index)
  const clear = world.clear
  return Object.assign(world, {
    passes: probe.passes,
    clear() {
      clear()
      probe.passes.length = 0
    },
    profileStep() {
      probe.begin()
      try {
        world.advance(step)
      }
      finally {
        probe.end()
      }
    },
  })
}
