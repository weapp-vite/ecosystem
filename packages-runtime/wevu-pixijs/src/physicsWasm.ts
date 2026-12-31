import type { Joint, Joint2D } from './2d/rigidJoints'
import type { Rigid, RigidBody2D } from './2d/rigidTypes'
import type { RigidWorld2D, RigidWorldOptions } from './2d/rigidWorld'
import { contactTracker } from './2d/rigidContacts'
import { makeJoint } from './2d/rigidJoints'
import { bits, finite, makeBody, nonnegative } from './2d/rigidTypes'
import { createGridRigidWorld2D } from './2d/rigidWorld'
import { createFixedStep } from './gameFixedStep'

export { createWasmDenseWorld3D } from './3d/wasmWorld'
export type { DenseStepTimings } from './3d/wasmWorld'

/**
 * 限制每帧送给固定步时钟的秒数，超出的时间优先留给下一帧。
 * 每个世界独用一个预算，单帧限额不得超过世界自身的 maxSteps × step。
 */
export function createPhysicsFrameBudget(frameSeconds = 1 / 60, maxDebtSeconds = 0.25) {
  if (!Number.isFinite(frameSeconds) || frameSeconds <= 0) {
    throw new RangeError('Expected a positive frame budget')
  }
  nonnegative(maxDebtSeconds)
  let debt = 0
  let dropped = 0
  return {
    get debtSeconds() { return debt },
    get droppedSeconds() { return dropped },
    take(seconds: number) {
      if (!Number.isFinite(seconds) || seconds <= 0) {
        return 0
      }
      const available = seconds + debt
      const used = Math.min(frameSeconds, available)
      const remaining = available - used
      debt = Math.min(maxDebtSeconds, remaining)
      dropped += remaining - debt
      return used
    },
    reset() {
      debt = dropped = 0
    },
  }
}

export interface WasmWorldOptions extends RigidWorldOptions {
  /** 每次调用必须返回一个新实例。可直接传入 weapp-vite 的 .wasm?init 初始化器。 */
  load: () => Promise<{ exports: unknown } | { instance: { exports: unknown } }>
  cellSize?: number
  /** 实验性顺序冲量；默认沿用逐轮检测求解。 */
  solver?: 'classic' | 'sequential'
  /** 默认加载失败后回退到 TS；设为 false 便于严格验收。 */
  fallback?: boolean
}

/**
 * 每次从主加载器重新实例化，失败或超时才尝试备用加载器。
 * 两次尝试分别计时（默认各 5 秒）；超时不取消底层任务，迟到的结果不会被采用。
 */
export function createPhysicsWasmLoader(
  primary: WasmWorldOptions['load'],
  secondary?: WasmWorldOptions['load'],
  timeoutMs = 5000,
): WasmWorldOptions['load'] {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError('Expected a positive physics WASM timeout')
  }

  async function attempt(load: WasmWorldOptions['load']) {
    let timer: ReturnType<typeof setTimeout>
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Physics WASM load timed out after ${timeoutMs}ms`)), timeoutMs)
    })
    try {
      return await Promise.race([load(), timeout])
    }
    finally {
      clearTimeout(timer!)
    }
  }

  return async () => {
    try {
      return await attempt(primary)
    }
    catch (first) {
      if (!secondary) {
        throw first
      }
      try {
        return await attempt(secondary)
      }
      catch (second) {
        const message = `Physics WASM primary: ${String(first)}; secondary: ${String(second)}`
        throw Object.assign(new Error(message), { errors: [first, second] })
      }
    }
  }
}

export interface WasmWorld2D extends RigidWorld2D {
  readonly backend: 'wasm' | 'ts'
  readonly fallbackReason?: string
  readonly memoryBytes: number
  /** 本次 advance 中实际使用顺序冲量的步数。 */
  readonly sequentialSteps: number
}

interface Engine {
  memory: { buffer: ArrayBuffer }
  abi: () => number
  enable_sequential: () => void
  ptr: (field: number) => number
  pose: (i: number) => void
  disturb: (n: number, m: number, i: number, neighbors: number) => void
  step: (n: number, m: number, dt: number, gx: number, gy: number, cell: number, iterations: number, threshold: number, speed: number, angular: number, delay: number, events: number) => number
  intersects: (i: number, j: number) => number
  query: (length: number, x: number, y: number, w: number, h: number) => number
  raycast: (length: number, x: number, y: number, dx: number, dy: number, mask: number, sensors: number, cell: number) => number
}

const claimed = new WeakSet<object>()
const stride = 19
const jointStride = 9
const capacity = 5004

function bind(exports: unknown) {
  const api = exports as Engine
  if (api?.abi?.() !== 1 || api.ptr(6) !== stride * 8 || api.ptr(7) !== jointStride * 8 || api.ptr(8) !== capacity || api.ptr(9) !== 65536
    || [api.pose, api.disturb, api.step, api.intersects, api.query, api.raycast].some(fn => typeof fn !== 'function')) {
    throw new Error('Incompatible physics WASM ABI')
  }
  const { buffer } = api.memory
  if (!buffer?.byteLength || claimed.has(buffer)) {
    throw new Error('Expected a fresh physics WASM instance')
  }
  const state = new Float64Array(buffer, api.ptr(0), stride * capacity)
  const flags = new Uint32Array(buffer, state.byteOffset, state.length * 2)
  const constraints = new Float64Array(buffer, api.ptr(1), jointStride * capacity)
  const jointIds = new Uint32Array(buffer, constraints.byteOffset, constraints.length * 2)
  const contacts = new Uint32Array(buffer, api.ptr(2), api.ptr(9))
  const counts = new Uint32Array(buffer, api.ptr(3), 3)
  const result = new Uint16Array(buffer, api.ptr(4), capacity)
  const ray = new Float64Array(buffer, api.ptr(5), 3)
  claimed.add(buffer)
  return { api, buffer, state, flags, constraints, jointIds, contacts, counts, result, ray }
}

function nativeWorld(options: WasmWorldOptions, cell: number, memory: ReturnType<typeof bind>): WasmWorld2D {
  const { api, buffer, state, flags, constraints, jointIds, contacts, counts, result, ray } = memory
  const gx = finite(options.gravityX ?? 0)
  const gy = finite(options.gravityY ?? 0)
  const threshold = nonnegative(options.bounceThreshold ?? 0)
  const iterations = options.iterations ?? 4
  if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > 0xFFFFFFFF) {
    throw new RangeError('Invalid rigid solver iterations')
  }
  const sleep = typeof options.sleep === 'object' ? options.sleep : undefined
  const speed = nonnegative(sleep?.speed ?? 0.1) ** 2
  const angular = nonnegative(sleep?.angularSpeed ?? 0.01)
  const delay = options.sleep ? nonnegative(sleep?.delay ?? 0.5) : -1
  const tracker = options.onContact && contactTracker(options.onContact)
  const stats = { steps: 0, contacts: 0, candidatePairs: 0 }
  const bodies: Rigid[] = []
  const joints: Joint[] = []
  const slots = new Map<RigidBody2D, number>()
  let serial = 0
  let failed = false
  let sequentialSteps = 0

  function slot(b: RigidBody2D) {
    const i = slots.get(b)
    if (i === undefined) {
      throw new Error('Body does not belong to this world')
    }
    return i
  }

  function wake(i: number, neighbors = false) {
    if (delay < 0) {
      return
    }
    api.disturb(bodies.length, joints.length, i, Number(neighbors))
    for (let j = 0; j < bodies.length; j++) {
      bodies[j]!.sleeping = !!(flags[2 * stride * j + 36]! & 8)
    }
  }

  function jointSlots(index: number) {
    const j = joints[index]!
    const k = index * jointStride * 2
    jointIds[k] = slot(j.a)
    jointIds[k + 1] = slot(j.b)
  }

  function removeJoint(handle: Joint2D) {
    const i = joints.indexOf(handle as Joint)
    if (i < 0) {
      return false
    }
    wake(slot(handle.a))
    wake(slot(handle.b))
    constraints.copyWithin(i * jointStride, (i + 1) * jointStride, joints.length * jointStride)
    joints.splice(i, 1)
    return true
  }

  function sync() {
    for (let i = 0, k = 0; i < bodies.length; i++, k += stride) {
      const b = bodies[i]!
      b.x = state[k]!
      b.y = state[k + 1]!
      b.vx = state[k + 2]!
      b.vy = state[k + 3]!
      b.angle = state[k + 4]!
      b.angularVelocity = state[k + 5]!
      if (delay >= 0) {
        b.sleeping = !!(flags[k * 2 + 36]! & 8)
      }
    }
  }

  function step(dt: number) {
    failed = true
    const code = api.step(bodies.length, joints.length, dt, gx, gy, cell, iterations, threshold, speed, angular, delay, Number(!!tracker))
    if ((code !== 1 && code !== 4) || buffer !== api.memory.buffer) {
      throw new Error(`Physics WASM step failed (${code}); clear the world before reuse`)
    }
    failed = false
    if (code === 4) {
      sequentialSteps++
    }
    stats.steps++
    stats.candidatePairs += counts[0]!
    stats.contacts += counts[1]!
    if (tracker) {
      sync()
      // 先消费本步缓冲，再派发。回调移除或清空不会使后续索引指向错误对象。
      for (let i = 0; i < counts[2]!; i++) {
        const pair = contacts[i]!
        tracker.touch(bodies[pair >>> 16]!, bodies[pair & 65535]!)
      }
      tracker.flush()
    }
  }
  const clock = createFixedStep(step, options)
  return {
    backend: 'wasm',
    memoryBytes: buffer.byteLength,
    stats,
    get sequentialSteps() { return sequentialSteps },
    get size() { return bodies.length },
    advance(seconds) {
      if (failed) {
        throw new Error('Clear the failed physics WASM world before reuse')
      }
      sequentialSteps = 0
      stats.steps = stats.candidatePairs = stats.contacts = 0
      const fraction = clock.advance(seconds)
      if (!tracker && stats.steps) {
        sync()
      }
      return fraction
    },
    add(input) {
      const i = bodies.length
      if (i >= capacity) {
        throw new RangeError('Physics WASM body capacity exceeded')
      }
      const b = makeBody(input, ++serial)
      const k = i * stride
      state.set([b.x, b.y, b.vx, b.vy, b.angle, b.angularVelocity, b.width, b.height, b.inverse, b.inertiaInverse, b.restitution, b.friction], k)
      state[k + 16] = 0
      flags[k * 2 + 34] = b.category
      flags[k * 2 + 35] = b.mask
      flags[k * 2 + 36] = Number(b.shape === 'circle') | (Number(b.sensor) << 1) | (Number(b.bullet) << 2)
      flags[k * 2 + 37] = 0
      api.pose(i)
      slots.set(b, i)
      bodies.push(b)
      if (!b.inverse && !b.sensor) {
        wake(i, true)
      }
      return b
    },
    remove(body) {
      const i = slots.get(body)
      if (i === undefined) {
        return false
      }
      wake(i, true)
      for (let j = joints.length - 1; j >= 0; j--) {
        const joint = joints[j]!
        if (joint.a === body || joint.b === body) {
          removeJoint(joint)
        }
      }
      tracker?.remove(bodies[i]!)
      slots.delete(body)
      state.copyWithin(i * stride, (i + 1) * stride, bodies.length * stride)
      bodies.splice(i, 1)
      for (let j = i; j < bodies.length; j++) {
        slots.set(bodies[j]!, j)
      }
      for (let j = 0; j < joints.length; j++) {
        jointSlots(j)
      }
      api.pose(capacity)
      return true
    },
    clear() {
      clock.reset()
      tracker?.clear()
      slots.clear()
      joints.length = bodies.length = serial = 0
      sequentialSteps = 0
      stats.steps = stats.candidatePairs = stats.contacts = 0
      failed = false
      api.pose(capacity)
    },
    wake(body) { wake(slot(body), true) },
    move(body, x, y) {
      const i = slot(body)
      finite(x)
      finite(y)
      wake(i, true)
      state[i * stride] = bodies[i]!.x = x
      state[i * stride + 1] = bodies[i]!.y = y
      api.pose(i)
      wake(i, true)
    },
    setAngle(body, angle) {
      const i = slot(body)
      finite(angle)
      wake(i, true)
      state[i * stride + 4] = bodies[i]!.angle = angle
      api.pose(i)
      wake(i, true)
    },
    setVelocity(body, vx, vy) {
      const i = slot(body)
      finite(vx)
      finite(vy)
      if (body.mass) {
        wake(i)
        state[i * stride + 2] = bodies[i]!.vx = vx
        state[i * stride + 3] = bodies[i]!.vy = vy
      }
    },
    setAngularVelocity(body, speed) {
      const i = slot(body)
      finite(speed)
      if (bodies[i]!.inertiaInverse) {
        wake(i)
        state[i * stride + 5] = bodies[i]!.angularVelocity = speed
      }
    },
    impulse(body, x, y, point) {
      const i = slot(body)
      const b = bodies[i]!
      finite(x)
      finite(y)
      const torque = point ? (finite(point.x) - b.x) * y - (finite(point.y) - b.y) * x : 0
      if (b.inverse && (x || y)) {
        wake(i)
        state[i * stride + 2] = b.vx += x * b.inverse
        state[i * stride + 3] = b.vy += y * b.inverse
        state[i * stride + 5] = b.angularVelocity += torque * b.inertiaInverse
      }
    },
    setFilter(body, filter) {
      const i = slot(body)
      const category = bits(filter.category ?? body.category)
      const mask = bits(filter.mask ?? body.mask)
      wake(i, true)
      flags[i * stride * 2 + 34] = bodies[i]!.category = category
      flags[i * stride * 2 + 35] = bodies[i]!.mask = mask
    },
    intersects(a, b) { return !!api.intersects(slot(a), slot(b)) },
    query({ x, y, width, height }, out = []) {
      const n = api.query(bodies.length, finite(x), finite(y), nonnegative(width), nonnegative(height))
      out.length = 0
      for (let i = 0; i < n; i++) {
        out.push(bodies[result[i]!]!)
      }
      return out
    },
    raycast(x, y, endX, endY, filter) {
      const dx = finite(endX) - finite(x)
      const dy = finite(endY) - finite(y)
      const i = api.raycast(bodies.length, x, y, dx, dy, bits(filter?.mask ?? -1), Number(filter?.includeSensors !== false), cell)
      const fraction = ray[0]!
      return i < 0 ? undefined : { body: bodies[i]!, fraction, x: x + dx * fraction, y: y + dy * fraction, nx: ray[1]!, ny: ray[2]! }
    },
    addJoint(a, b, spec) {
      if (joints.length >= capacity) {
        throw new RangeError('Physics WASM joint capacity exceeded')
      }
      const joint = makeJoint(bodies[slot(a)]!, bodies[slot(b)]!, spec)
      // 无关节时内核跳过圆的朝向计算，首次连接时刷新锚点坐标系。
      api.pose(slot(a))
      api.pose(slot(b))
      const i = joints.push(joint) - 1
      jointSlots(i)
      jointIds[i * jointStride * 2 + 2] = spec.type === 'hinge' ? 0 : spec.type === 'rope' ? 1 : 2
      constraints.set([joint.ax, joint.ay, joint.bx, joint.by, joint.length, joint.stiffness, joint.damping], i * jointStride + 2)
      wake(slot(a))
      wake(slot(b))
      return joint
    },
    removeJoint,
  }
}

/** 异步创建独立实例；只有初始化失败可以回退，运行中不丢弃已有场景。 */
export async function createWasmRigidWorld2D(options: WasmWorldOptions): Promise<WasmWorld2D> {
  const cell = finite(options.cellSize ?? 9)
  if (cell <= 0) {
    throw new RangeError('Expected a positive cell size')
  }
  let memory: ReturnType<typeof bind>
  try {
    if (options.rotatingCcd) {
      throw new Error('Rotating CCD requires the TypeScript solver')
    }
    const result = await options.load()
    memory = bind(('instance' in result ? result.instance : result).exports)
    if (options.solver === 'sequential') {
      memory.api.enable_sequential()
    }
  }
  catch (error) {
    if (options.fallback === false) {
      throw error
    }
    return Object.assign(createGridRigidWorld2D({ ...options, cellSize: cell }), {
      backend: 'ts' as const,
      memoryBytes: 0,
      sequentialSteps: 0,
      fallbackReason: String(error),
    })
  }
  return nativeWorld(options, cell, memory)
}
