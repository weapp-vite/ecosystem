import type { FixedStepOptions } from '../gameFixedStep'
import type { RotatingBodyOptions3D } from './rotationTypes'
import { createFixedStep } from '../gameFixedStep'

/** 本次 advance 实际耗时（毫秒）。碰撞包含空间索引、窄相和冲量求解。 */
export interface DenseStepTimings {
  integrate: number
  solve: number
  pack: number
}

interface Kernel {
  memory: { buffer: ArrayBuffer }
  abi: () => number
  capacity: () => number
  state: () => number
  stats: () => number
  observeRotation?: (index: number) => void
  profileIntegrate?: (dt: number, x: number, y: number, z: number, reset: number) => number
  profileSolve?: (iterations: number) => number
  profilePack?: () => void
  contactCounts?: (enabled: number) => number
  contactPoints?: (enabled: number) => number
  setDynamics?: (gravityY: number, restitution: number, friction: number) => number
  poses?: (start: number) => number
  instances?: (start: number) => number
  init: (count: number) => number
  stepBatch?: (dt: number, iterations: number, x: number, y: number, z: number, steps: number) => number
  stepDriven?: (dt: number, iterations: number, x: number, y: number, z: number) => number
  step: (dt: number, iterations: number) => number
}

// 大场景直接上传实例流；未读取的姿态不必提前分配九个 TypedArray 视图。
class DenseHandle {
  private views?: Float64Array[]
  private basis?: readonly [Float64Array, Float64Array, Float64Array]

  constructor(private state: Float64Array, private base: number, readonly radius: number, private observe?: Kernel['observeRotation']) {}

  private view(offset: number) {
    const views = this.views ??= []
    return views[offset] ??= this.state.subarray(this.base + offset, this.base + offset + 3)
  }

  /** 在质心施加世界坐标冲量；静态刚体不响应。 */
  impulse(x: number, y: number, z: number) {
    const i = this.base
    const inverse = this.state[i + 16]!
    const vx = this.state[i + 3]! + inverse * x
    const vy = this.state[i + 4]! + inverse * y
    const vz = this.state[i + 5]! + inverse * z
    if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz)) {
      throw new RangeError('Invalid dense impulse')
    }
    this.state[i + 3] = vx
    this.state[i + 4] = vy
    this.state[i + 5] = vz
  }

  get position() { return this.view(0) }
  get velocity() { return this.view(3) }
  get rotation() {
    // 首读后持续更新原来的视图；包括 start 之前取得的引用。
    if (this.observe) {
      this.observe(this.base / 32)
      this.observe = undefined
    }
    return this.view(6)
  }

  get angularVelocity() { return this.view(9) }
  get halfSize() { return this.view(12) }
  get axes() { return this.basis ??= [this.view(19), this.view(22), this.view(25)] as const }
  get angularMomentum() { return this.view(28) }
}

const owners = new WeakSet<object>()

/** 独立实例、固定拓扑的密集球盒世界。首步前添加刚体，后续只读原位更新的线性内存。 */
export function createWasmDenseWorld3D(instance: { exports: unknown }, options: FixedStepOptions & { iterations?: number } = {}) {
  const kernel = instance.exports as Kernel
  const iterations = options.iterations ?? 4
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 64 || kernel.abi() !== 1 || owners.has(kernel.memory)) {
    throw new RangeError('Invalid or reused dense physics kernel')
  }
  const capacity = kernel.capacity()
  const buffer = kernel.memory.buffer
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 10048) {
    throw new RangeError('Invalid WASM capacity')
  }
  const state = new Float64Array(buffer, kernel.state(), capacity * 32)
  const counts = new Int32Array(buffer, kernel.stats(), 2)
  const stats = { steps: 0, contacts: 0, candidatePairs: 0 }
  let size = 0
  let running = false
  let ax = 0
  let ay = 0
  let az = 0
  function start() {
    if (!running) {
      if (kernel.init(size) !== 0) {
        throw new Error('Invalid WASM body data')
      }
      running = true
    }
  }
  const dt = options.step ?? 1 / 60
  // 固定时钟只决定本帧的步数。批量内核保留每个子步的碰撞与计数，只在末尾打包。
  const clock = createFixedStep(() => {
    stats.steps++
  }, { step: dt, maxSteps: options.maxSteps })
  function profiled(steps: number, timing: DenseStepTimings) {
    let begin = Date.now()
    for (let i = 0; i < steps; i++) {
      if (kernel.profileIntegrate!(dt, ax, ay, az, Number(i === 0))) {
        return 1
      }
      const split = Date.now()
      timing.integrate += Math.max(0, split - begin)
      if (kernel.profileSolve!(iterations)) {
        return 1
      }
      begin = Date.now()
      timing.solve += Math.max(0, begin - split)
    }
    kernel.profilePack!()
    timing.pack += Math.max(0, Date.now() - begin)
    return 0
  }
  function simulate(steps: number, timing?: DenseStepTimings) {
    let status: number
    if (timing) {
      status = profiled(steps, timing)
    }
    else if (steps > 1) {
      status = kernel.stepBatch!(dt, iterations, ax, ay, az, steps)
    }
    else {
      status = ax || ay || az ? kernel.stepDriven!(dt, iterations, ax, ay, az) : kernel.step(dt, iterations)
    }
    if (status !== 0 || buffer !== kernel.memory.buffer) {
      throw new Error('Invalid WASM step or memory replacement')
    }
    stats.contacts += counts[0]!
    stats.candidatePairs += counts[1]!
  }
  owners.add(kernel.memory)
  return {
    start,
    /** 按槽位低三位给各轴分配正负方向，形成持续对流；零向量关闭。 */
    setCounterflow(x: number, y: number, z: number) {
      if (!kernel.stepDriven || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new RangeError('Counterflow requires a large kernel and finite acceleration')
      }
      ax = x
      ay = y
      az = z
    },
    /** 开关逐体接触统计。大内核原位更新最近一次步进的首轮接触数（含静态体，批量多步饱和于 65535）。 */
    contactCounts(enabled: boolean) {
      if (!kernel.contactCounts) {
        return undefined
      }
      start()
      const offset = kernel.contactCounts(Number(enabled))
      return enabled ? new Uint16Array(buffer, offset, size) : undefined
    },
    /** 位姿流专用。首项为末子步首轮记录数，其后每项为 A、B 原始槽位、世界坐标 XYZ、B 指向 A 的单位法线。容量满时截断。 */
    contactPoints(enabled: boolean) {
      const offset = kernel.contactPoints?.(Number(enabled))
      return enabled && offset ? new Float32Array(buffer, offset, 9 * capacity) : undefined
    },
    /** 原位调整世界 Y 轴加速度及所有刚体（含静态墙）的弹性、摩擦，下一步起生效。 */
    setDynamics(gravityY: number, restitution: number, friction: number) {
      start()
      if (kernel.setDynamics?.(gravityY, restitution, friction) !== 0) {
        throw new RangeError('Dense dynamics require the large kernel and valid coefficients')
      }
    },
    /** 订阅末尾的连续刚体。pose 每体为位置三元组和 xyzw 四元数，与默认矩阵流互斥。 */
    instanceStream(skip: number, layout: 'matrix' | 'pose' = 'matrix') {
      if (!Number.isInteger(skip) || skip < 0 || skip >= size) {
        throw new RangeError('Invalid instance range')
      }
      const subscribe = layout === 'pose' ? kernel.poses : kernel.instances
      if (!subscribe) {
        return undefined
      }
      start()
      const offset = subscribe(skip)
      if (!offset) {
        throw new Error('Invalid instance stream')
      }
      return new Float32Array(buffer, offset, (size - skip) * (layout === 'pose' ? 7 : 16))
    },
    stats: stats as Readonly<typeof stats>,
    get size() { return size },
    add(input: RotatingBodyOptions3D) {
      if (running || size >= capacity) {
        throw new RangeError('WASM body list is fixed or full')
      }
      const { position, velocity, angularVelocity, rotation, mass = 1, radius = 0, halfSize, restitution = 0, friction = 0.3 } = input
      if (!(mass >= 0 && Number.isFinite(mass)) || (halfSize ? input.radius !== undefined : !(radius > 0))) {
        throw new RangeError('Invalid WASM shape or mass')
      }
      const i = size * 32
      for (let k = 0; k < 3; k++) {
        state[i + k] = position[k]!
        state[i + 3 + k] = velocity?.[k] ?? 0
        state[i + 6 + k] = rotation?.[k] ?? 0
        state[i + 9 + k] = angularVelocity?.[k] ?? 0
        state[i + 12 + k] = halfSize?.[k] ?? radius
      }
      state[i + 15] = radius
      state[i + 16] = mass ? 1 / mass : 0
      state[i + 17] = restitution
      state[i + 18] = friction
      state[i + 31] = kernel.observeRotation ? 1 : 0
      size++
      return new DenseHandle(state, i, radius, kernel.observeRotation)
    },
    /** 仅大内核传入 timing 时按阶段读时钟；结果原位覆盖，无子步时各项为零。 */
    advance(seconds: number, timing?: DenseStepTimings) {
      if (timing) {
        if (!kernel.profileIntegrate || !kernel.profileSolve || !kernel.profilePack) {
          throw new Error('Profiling requires the large dense kernel')
        }
        timing.integrate = timing.solve = timing.pack = 0
      }
      start()
      stats.steps = stats.contacts = stats.candidatePairs = 0
      const fraction = clock.advance(seconds)
      let remaining = stats.steps
      while (remaining > 0) {
        const steps = kernel.stepBatch ? Math.min(remaining, 32) : 1
        simulate(steps, timing)
        remaining -= steps
      }
      return fraction
    },
  }
}
