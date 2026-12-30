import type { JointOptions3D } from './joints'
import type { RotatingWorldOptions3D } from './rotatingWorld'
import type { RotatingBodyOptions3D, XYZ } from './rotationTypes'
import { createFixedStep } from '../gameFixedStep'

type Vec = Readonly<XYZ>
const zero: Vec = [0, 0, 0]
const zAxis: Vec = [0, 0, 1]

/** 原位更新的只读视图；移除刚体或清空世界后失效。请用世界方法改变运动状态。 */
export interface WasmJointBody3D {
  readonly position: Float64Array
  readonly velocity: Float64Array
  readonly rotation: Float64Array
  readonly angularVelocity: Float64Array
  readonly angularMomentum: Float64Array
  readonly axes: readonly [Float64Array, Float64Array, Float64Array]
  readonly halfSize: Float64Array
  readonly inertia: Float64Array
  readonly radius: number
  readonly sleeping: boolean
}

export interface WasmJoint3D {
  readonly a: WasmJointBody3D
  readonly b: WasmJointBody3D
  readonly type: JointOptions3D['type']
}

interface Kernel {
  memory: { buffer: ArrayBuffer }
  abi: () => number
  capacity: () => number
  state: () => number
  stats: () => number
  sleeping: () => number
  inertia: () => number
  initJoints: (x: number, y: number, z: number, speed: number, spin: number, delay: number, threshold: number) => number
  addBody: (id: number) => number
  removeBody: (id: number) => void
  addJoint: (a: number, b: number, kind: number, filter: number, length: number, stiffness: number, damping: number, ...vectors: number[]) => number
  removeJoint: (index: number) => void
  intersects: (a: number, b: number) => number
  wake: (id: number) => void
  setPose: (id: number, rotation: number, x: number, y: number, z: number) => number
  setMotion: (id: number, mode: number, x: number, y: number, z: number, px: number, py: number, pz: number) => number
  stepJoints: (dt: number, iterations: number, steps: number) => number
  clear: () => void
}

function vector(v: Vec) {
  if (v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError('Expected a finite 3D vector')
  }
  return v
}

/** 独占 dense3d-joints.wasm 实例。宿主只维护句柄与固定时钟，关节、接触、休眠和唤醒均由内核完成。 */
export function createWasmJointWorld3D(instance: { exports: unknown }, options: RotatingWorldOptions3D = {}) {
  const kernel = instance.exports as Kernel
  const gravity = vector(options.gravity ?? zero)
  const dt = options.step ?? 1 / 60
  const iterations = options.iterations ?? (options.sleep ? 16 : 10)
  const sleep = typeof options.sleep === 'object' ? options.sleep : {}
  const delay = sleep.delay ?? 0.5
  const threshold = options.bounceThreshold ?? (options.sleep ? Math.hypot(...gravity) * dt : 0)
  const stats = { steps: 0, contacts: 0, candidatePairs: 0 }
  const clock = createFixedStep(() => {
    stats.steps++
  }, options)
  if (!kernel?.initJoints || kernel.abi() !== 2 || !Number.isInteger(iterations) || iterations < 1 || iterations > 64 || delay < 0
    || kernel.initJoints(...gravity, sleep.speed ?? 0.08, sleep.angularSpeed ?? 0.05, options.sleep ? delay : -1, threshold)) {
    throw new RangeError('Invalid joint world options or reused WASM joint kernel')
  }
  const buffer = kernel.memory.buffer
  const capacity = kernel.capacity()
  const state = new Float64Array(buffer, kernel.state(), capacity * 32)
  const counts = new Int32Array(buffer, kernel.stats(), 2)
  const asleep = new Uint8Array(buffer, kernel.sleeping(), capacity)
  const inertia = new Float64Array(buffer, kernel.inertia(), capacity * 3)
  const members = new Map<WasmJointBody3D, number>()
  const free: number[] = []
  const joints: WasmJoint3D[] = []

  function member(body: WasmJointBody3D) {
    const id = members.get(body)
    if (id === undefined) {
      throw new Error('Body does not belong to this world')
    }
    return id
  }
  function motion(body: WasmJointBody3D, mode: number, value: Vec, point: Vec = zero) {
    if (kernel.setMotion(member(body), mode, ...vector(value), ...vector(point))) {
      throw new RangeError('Invalid body motion')
    }
  }

  return {
    stats: stats as Readonly<typeof stats>,
    get size() { return members.size },
    get jointCount() { return joints.length },
    add(input: RotatingBodyOptions3D): WasmJointBody3D {
      const { position, velocity = zero, rotation = zero, angularVelocity = zero, halfSize, mass = 1, radius = 0, restitution = 0, friction = 0.3 } = input
      if (members.size >= capacity || !(mass >= 0 && Number.isFinite(mass)) || (halfSize ? input.radius !== undefined : !(radius > 0))) {
        throw new RangeError('Invalid WASM body or full world')
      }
      const id = free.length ? free[free.length - 1]! : members.size
      const i = id * 32
      state.set(vector(position), i)
      state.set(vector(velocity), i + 3)
      state.set(vector(rotation), i + 6)
      state.set(vector(angularVelocity), i + 9)
      if (halfSize) {
        state.set(vector(halfSize), i + 12)
      }
      state[i + 15] = radius
      state[i + 16] = mass ? 1 / mass : 0
      state[i + 17] = restitution
      state[i + 18] = friction
      if (kernel.addBody(id)) {
        throw new RangeError('Invalid WASM body properties')
      }
      free.pop()
      const body: WasmJointBody3D = {
        position: state.subarray(i, i + 3),
        velocity: state.subarray(i + 3, i + 6),
        rotation: state.subarray(i + 6, i + 9),
        angularVelocity: state.subarray(i + 9, i + 12),
        halfSize: state.subarray(i + 12, i + 15),
        axes: [state.subarray(i + 19, i + 22), state.subarray(i + 22, i + 25), state.subarray(i + 25, i + 28)],
        angularMomentum: state.subarray(i + 28, i + 31),
        inertia: inertia.subarray(id * 3, id * 3 + 3),
        radius,
        get sleeping() { return asleep[id] !== 0 },
      }
      members.set(body, id)
      return body
    },
    remove(body: WasmJointBody3D) {
      const id = members.get(body)
      if (id === undefined) {
        return false
      }
      kernel.removeBody(id)
      for (let i = joints.length - 1; i >= 0; i--) {
        if (joints[i]!.a === body || joints[i]!.b === body) {
          joints.splice(i, 1)
        }
      }
      members.delete(body)
      free.push(id)
      return true
    },
    addJoint(a: WasmJointBody3D, b: WasmJointBody3D, input: JointOptions3D): WasmJoint3D {
      const kind = input.type === 'distance' ? 0 : input.type === 'hinge' ? 1 : input.type === 'spring' ? 2 : input.type === 'rope' ? 3 : -1
      const length = input.type === 'hinge' ? 0 : input.length
      const stiffness = input.type === 'spring' ? input.stiffness : 0
      const damping = input.type === 'spring' ? input.damping : 0
      const axisA = input.type === 'hinge' ? input.axisA ?? zAxis : zAxis
      const axisB = input.type === 'hinge' ? input.axisB ?? zAxis : zAxis
      if (kernel.addJoint(
        member(a),
        member(b),
        kind,
        Number(!input.collideConnected),
        length,
        stiffness,
        damping,
        ...vector(input.anchorA ?? zero),
        ...vector(input.anchorB ?? zero),
        ...vector(axisA),
        ...vector(axisB),
      )) {
        throw new RangeError('Invalid WASM joint or full world')
      }
      const joint = { a, b, type: input.type }
      joints.push(joint)
      return joint
    },
    removeJoint(joint: WasmJoint3D) {
      const index = joints.indexOf(joint)
      if (index < 0) {
        return false
      }
      kernel.removeJoint(index)
      joints.splice(index, 1)
      return true
    },
    intersects(a: WasmJointBody3D, b: WasmJointBody3D) {
      return !!kernel.intersects(member(a), member(b))
    },
    wake(body: WasmJointBody3D) {
      kernel.wake(member(body))
    },
    move(body: WasmJointBody3D, position: Vec) {
      kernel.setPose(member(body), 0, ...vector(position))
    },
    setRotation(body: WasmJointBody3D, rotation: Vec) {
      if (kernel.setPose(member(body), 1, ...vector(rotation))) {
        throw new RangeError('Invalid WASM body rotation')
      }
    },
    setVelocity(body: WasmJointBody3D, velocity: Vec) {
      motion(body, 0, velocity)
    },
    setAngularVelocity(body: WasmJointBody3D, angularVelocity: Vec) {
      motion(body, 1, angularVelocity)
    },
    impulse(body: WasmJointBody3D, impulse: Vec, point?: Vec) {
      motion(body, point ? 3 : 2, impulse, point)
    },
    advance(seconds: number) {
      stats.steps = stats.contacts = stats.candidatePairs = 0
      const fraction = clock.advance(seconds)
      for (let pending = stats.steps; pending > 0; pending -= 32) {
        if (kernel.stepJoints(dt, iterations, Math.min(32, pending)) || buffer !== kernel.memory.buffer) {
          throw new Error('Invalid WASM joint step or memory replacement')
        }
        stats.contacts += counts[0]!
        stats.candidatePairs += counts[1]!
      }
      return fraction
    },
    resetClock: clock.reset,
    clear() {
      kernel.clear()
      clock.reset()
      members.clear()
      free.length = joints.length = 0
      stats.steps = stats.contacts = stats.candidatePairs = 0
    },
  }
}
