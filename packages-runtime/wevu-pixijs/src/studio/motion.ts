import { createSkeleton3D } from '../3d/skeleton'

/** 两节骨骼沿局部正 X 轴绑定，夹角为从伸直到折叠的弯曲量（弧度）。 */
export interface TwoBoneIKOptions3D {
  upper: number
  lower: number
  minBend?: number
  maxBend?: number
}

function checkValues(values: ArrayLike<number>, size: number) {
  if (values.length !== size) {
    throw new RangeError('Invalid motion channel count')
  }
  for (let i = 0; i < size; i++) {
    if (!Number.isFinite(values[i])) {
      throw new RangeError('Non-finite motion value')
    }
  }
}

/**
 * 双骨解析 IK。目标和极点均相对根关节，极点控制肘部偏向，超出约束时就近停在边界。
 * solve 同步更新 rig 的蒙皮矩阵，复用返回值；rotations 可写入更大骨架的连续局部 XYZ 通道。
 */
export function createTwoBoneIK3D({ upper, lower, minBend = 0, maxBend = Math.PI }: TwoBoneIKOptions3D) {
  if (!(upper > 0 && lower > 0 && Number.isFinite(Math.fround(upper + lower))
    && minBend >= 0 && minBend <= maxBend && maxBend <= Math.PI)) {
    throw new RangeError('Invalid bone lengths or bend limits')
  }
  const rig = createSkeleton3D([
    { parent: -1, offset: [0, 0, 0] },
    { parent: 0, offset: [upper, 0, 0] },
    { parent: 1, offset: [lower, 0, 0] },
  ])
  const elbow = new Float32Array(3)
  const end = new Float32Array(3)
  const rotations = new Float32Array(9)
  const result = { elbow, end, rotations, bend: 0, reachable: false, error: 0 }
  const difference = upper - lower
  const product = 4 * upper * lower
  const radius = (bend: number) => bend === Math.PI ? Math.abs(difference) : Math.sqrt(difference ** 2 + product * Math.cos(bend / 2) ** 2)
  const near = radius(maxBend)
  const far = minBend === 0 ? upper + lower : radius(minBend)

  function solve(target: ArrayLike<number>, pole: ArrayLike<number>) {
    checkValues(target, 3)
    checkValues(pole, 3)
    const distance = Math.hypot(target[0]!, target[1]!, target[2]!)
    const reach = Math.min(far, Math.max(near, distance))
    const error = Math.abs(distance - reach)
    // 目标在根上时任选垂直于极点的轴，让等长骨骼仍可朝极点完全折叠。
    const horizontal = Math.hypot(pole[0]!, pole[1]!)
    const ux = distance ? target[0]! / distance : horizontal ? pole[1]! / horizontal : 1
    const uy = distance ? target[1]! / distance : horizontal ? -pole[0]! / horizontal : 0
    const uz = distance ? target[2]! / distance : 0
    let nx = uy * pole[2]! - uz * pole[1]!
    let ny = uz * pole[0]! - ux * pole[2]!
    let nz = ux * pole[1]! - uy * pole[0]!
    let length = Math.hypot(nx, ny, nz)
    if (length <= 1e-10 * Math.hypot(horizontal, pole[2]!)) {
      // 极点与目标共线：改用不平行的参考轴构造弯曲平面。
      nx = Math.abs(uy) < 0.9 ? -uz : 0
      ny = Math.abs(uy) < 0.9 ? 0 : uz
      nz = Math.abs(uy) < 0.9 ? ux : -uy
      length = Math.hypot(nx, ny, nz)
    }
    nx /= length
    ny /= length
    nz /= length
    const px = ny * uz - nz * uy
    const py = nz * ux - nx * uz
    const pz = nx * uy - ny * ux
    // 在目标方向及其垂直方向上求两球交圆的圆心和半径。
    const along = reach ? (reach + difference * (upper + lower) / reach) / 2 : 0
    const height = Math.sqrt(Math.max(0, (upper - along) * (upper + along)))
    const x = ux * along + px * height
    const y = uy * along + py * height
    const z = uz * along + pz * height
    elbow[0] = x
    elbow[1] = y
    elbow[2] = z
    end[0] = ux * reach
    end[1] = uy * reach
    end[2] = uz * reach
    // 从正交基分解骨架使用的 Rz × Ry × Rx，竖直时将滚转并入偏航。
    const xy = Math.hypot(x, y)
    const yx = (px * along - ux * height) / upper
    const yy = (py * along - uy * height) / upper
    const yz = (pz * along - uz * height) / upper
    rotations[0] = xy > 1e-10 * upper ? Math.atan2(yz, nz) : 0
    rotations[1] = Math.atan2(-z, xy)
    rotations[2] = xy > 1e-10 * upper ? Math.atan2(y, x) : Math.atan2(-yx, yy)
    result.bend = Math.atan2(height * reach, along * reach - upper * upper)
    rotations[5] = -result.bend
    rig.pose(rotations)
    result.error = error
    result.reachable = error <= 1e-10 * (upper + lower)
    return result
  }
  return { rig, solve }
}

/** 使用状态内秒数采样，须写满所有数值通道。 */
export type MotionSampler = (time: number, pose: Float32Array) => void

/** 跳转按声明顺序匹配；事件只在当前步有效，条件读取步首的状态时间。 */
export interface MotionTransition {
  from: string
  to: string
  event?: string
  when?: (elapsed: number) => boolean
  duration?: number
}

/** 数值姿态状态图，过渡时同时推进两段动画；打断混合时从当前可见姿态继续。 */
export interface MotionMachineOptions {
  initial: string
  channels: number
  states: Readonly<Record<string, MotionSampler>>
  transitions: readonly MotionTransition[]
  onTransition?: (from: string, to: string) => void
}

/** 每次 update 最多触发一次跳转，随后推进 delta 秒；reset 重新采样指定状态的首帧。返回的姿态缓冲会复用。 */
export function createMotionMachine({ initial, channels, states, transitions, onTransition }: MotionMachineOptions) {
  function checkState(name: string) {
    if (!Object.prototype.hasOwnProperty.call(states, name) || typeof states[name] !== 'function') {
      throw new RangeError(`Unknown motion state: ${name}`)
    }
  }
  checkState(initial)
  if (!Number.isSafeInteger(channels) || channels < 1) {
    throw new RangeError('Invalid motion channel count')
  }
  for (const edge of transitions) {
    checkState(edge.from)
    checkState(edge.to)
    const duration = edge.duration ?? 0
    if (!Number.isFinite(duration) || duration < 0) {
      throw new RangeError('Invalid motion blend duration')
    }
  }
  const pose = new Float32Array(channels)
  const previous = new Float32Array(channels)
  let state = initial
  let elapsed = 0
  let source: MotionSampler | undefined
  let sourceTime = 0
  let duration = 0
  function reset(name = initial) {
    checkState(name)
    state = name
    elapsed = duration = 0
    source = undefined
    states[state]!(0, pose)
    return pose
  }
  function update(delta: number, event?: string) {
    if (!Number.isFinite(delta) || delta < 0) {
      throw new RangeError('Invalid motion time step')
    }
    for (const edge of transitions) {
      if (edge.from !== state || (edge.event !== undefined && edge.event !== event) || (edge.when && !edge.when(elapsed))) {
        continue
      }
      const from = state
      source = elapsed < duration ? undefined : states[from]
      sourceTime = elapsed
      duration = edge.duration ?? 0
      if (duration && !source) {
        previous.set(pose)
      }
      state = edge.to
      elapsed = 0
      onTransition?.(from, state)
      break
    }
    elapsed += delta
    states[state]!(elapsed, pose)
    if (elapsed < duration) {
      source?.(sourceTime + elapsed, previous)
      const mix = elapsed / duration
      for (let i = 0; i < channels; i++) {
        pose[i] = previous[i]! * (1 - mix) + pose[i]! * mix
      }
    }
    return pose
  }
  reset()
  return {
    pose,
    reset,
    update,
    get state() { return state },
    get elapsed() { return elapsed },
    get blend() { return elapsed < duration ? elapsed / duration : 1 },
  }
}

/** 按顶点连续排列的 XYZ 增量。没有变化的属性可省略。 */
export interface MotionMorphTarget3D {
  positions?: ArrayLike<number>
  normals?: ArrayLike<number>
}

/**
 * 按基础属性 + Σ(权重 × 增量) 求形变，允许负权重和外推；归一化混合后的法线，相消时沿用基础方向。
 * 输入在采样期间只读，返回的 XYZ 数组由同一个采样器复用。
 */
export function createMorphTargets3D(base: { positions: ArrayLike<number>, normals?: ArrayLike<number> }, targets: readonly MotionMorphTarget3D[]) {
  const size = base.positions.length
  if (!size || size % 3 || !targets.length) {
    throw new RangeError('Invalid morph layout')
  }
  checkValues(base.positions, size)
  if (base.normals) {
    checkValues(base.normals, size)
    for (let i = 0; i < size; i += 3) {
      if (!base.normals[i] && !base.normals[i + 1] && !base.normals[i + 2]) {
        throw new RangeError('Invalid base normal')
      }
    }
  }
  for (const target of targets) {
    if ((!target.positions && !target.normals) || (target.normals && !base.normals)) {
      throw new RangeError('Invalid morph attributes')
    }
    if (target.positions) {
      checkValues(target.positions, size)
    }
    if (target.normals) {
      checkValues(target.normals, size)
    }
  }
  const positions = new Float32Array(size)
  const normals = base.normals ? new Float32Array(size) : undefined
  const result = { positions, normals }
  return (weights: ArrayLike<number>) => {
    checkValues(weights, targets.length)
    positions.set(base.positions)
    if (normals) {
      normals.set(base.normals!)
    }
    for (let j = 0; j < targets.length; j++) {
      const weight = weights[j]!
      if (!weight) {
        continue
      }
      const target = targets[j]!
      if (target.positions) {
        for (let i = 0; i < size; i++) {
          positions[i] = positions[i]! + target.positions[i]! * weight
        }
      }
      if (normals && target.normals) {
        for (let i = 0; i < size; i++) {
          normals[i] = normals[i]! + target.normals[i]! * weight
        }
      }
    }
    if (normals) {
      for (let i = 0; i < size; i += 3) {
        let x = normals[i]!
        let y = normals[i + 1]!
        let z = normals[i + 2]!
        let length = Math.hypot(x, y, z)
        if (!length) {
          x = base.normals![i]!
          y = base.normals![i + 1]!
          z = base.normals![i + 2]!
          length = Math.hypot(x, y, z)
        }
        normals[i] = x / length
        normals[i + 1] = y / length
        normals[i + 2] = z / length
      }
    }
    return result
  }
}
