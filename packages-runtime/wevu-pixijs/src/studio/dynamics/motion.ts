import type { XYZ } from '../../3d/rotationTypes'
import type { ConvexBody3D, Vector } from './geometry'
import type { ConvexHit3D } from './sweep'
import { add, cross, difference, dot, set } from '../../3d/rigidMath'
import { createAxisTest, tolerance } from './axes'
import { checkVector } from './geometry'
import { sweepConvex3D } from './sweep'

/** 一步内匀速平移和绕固定方向匀速转动，均使用世界坐标。 */
export interface ConvexMotion3D {
  /** 本步总位移，旋转支点也随之移动。 */
  delta?: Vector
  rotation?: {
    /** 非零转轴，无需归一化。 */
    axis: Vector
    /** 右手定则的带符号弧度，不折叠整圈。 */
    angle: number
    /** 起始支点，默认取物体的 position（局部原点）。 */
    pivot?: Vector
  }
}

const zero: Vector = [0, 0, 0]

export interface Spin<T = Pick<ConvexBody3D, 'vertices' | 'edges' | 'normals' | 'radius'>> {
  shape: T
  unit: Vector
  reach: number
  velocity: Vector
  center: Vector
  angle: number
  pose: (time: number, offset: XYZ, sign: number) => void
  projectMotion: (normal: Vector) => number
}

// 保留原始凸包拓扑。把 Rodrigues 公式中与时间无关的两项预先算好，
// 每次直接从初始姿态求值，不累积旋转误差，也不修改物体或重建凸包。
export function createSpin<T>(position: Vector, rotation: ConvexMotion3D['rotation'], geometry: (
  track: (v: Vector) => XYZ,
  arm: Vector,
  unit: Vector,
) => { shape: T, reach: number }): Spin<T> | undefined {
  if (!rotation) {
    return
  }
  const { axis, angle, pivot = position } = rotation
  checkVector(pivot)
  const scale = Math.max(Math.abs(axis[0]), Math.abs(axis[1]), Math.abs(axis[2]))
  if (!(scale > 0 && Number.isFinite(scale) && Number.isFinite(angle))) {
    throw new RangeError('Rotation requires a finite angle and nonzero finite axis')
  }
  if (!angle) {
    return
  }
  const unit: XYZ = [axis[0] / scale, axis[1] / scale, axis[2] / scale]
  const length = Math.hypot(...unit)
  set(unit, unit[0] / length, unit[1] / length, unit[2] / length)
  const vectors: { origin: Vector, tangent: XYZ, inward: XYZ, value: XYZ }[] = []
  function track(origin: Vector) {
    const tangent: XYZ = [0, 0, 0]
    const inward: XYZ = [0, 0, 0]
    const value: XYZ = [0, 0, 0]
    cross(tangent, unit, origin)
    cross(inward, unit, tangent)
    const vector = { origin, tangent, inward, value }
    vectors.push(vector)
    return vector
  }

  const arm: XYZ = [0, 0, 0]
  difference(arm, position, pivot)
  const center = track(arm)
  const { shape, reach } = geometry(v => track(v).value, arm, unit)
  const velocity: XYZ = [0, 0, 0]
  const omega: XYZ = [unit[0] * angle, unit[1] * angle, unit[2] * angle]
  return {
    shape,
    unit,
    reach,
    velocity,
    center: center.value,
    angle: Math.abs(angle),
    pose(time: number, offset: XYZ, sign: number) {
      const theta = angle * time
      const s = Math.sin(theta)
      const c = 2 * Math.sin(theta / 2) ** 2
      for (const { origin, tangent, inward, value } of vectors) {
        set(value, origin[0], origin[1], origin[2])
        add(value, tangent, s)
        add(value, inward, c)
      }
      // 只加支点偏移的变化量，避免远支点与小位移直接相减。
      add(offset, center.tangent, sign * s)
      add(offset, center.inward, sign * c)
    },
    projectMotion(normal: Vector) {
      // n·(ω×r) = (n×ω)·r；投影加速度的上界对本步内任一姿态成立。
      cross(velocity, normal, omega)
      return Math.hypot(...velocity) * Math.abs(angle) * reach
    },
  }
}

export function spinning(body: ConvexBody3D, rotation: ConvexMotion3D['rotation']) {
  return createSpin(body.position, rotation, (track, arm, unit) => {
    const radial: XYZ = [0, 0, 0]
    let reach = 0
    const points = new Map<Vector, XYZ>()
    const vertices = body.vertices.map((v) => {
      set(radial, arm[0] + v[0], arm[1] + v[1], arm[2] + v[2])
      cross(radial, unit, radial)
      reach = Math.max(reach, Math.hypot(...radial))
      const point = track(v)
      points.set(v, point)
      return point
    })
    const edges = body.edges.map(edge => ({
      start: points.get(edge.start)!,
      end: points.get(edge.end)!,
      direction: track(edge.direction),
      length: edge.length,
    }))
    const shape = { vertices, edges, normals: body.normals.map(track), radius: body.radius }
    return { shape, reach }
  })
}

// 网格遍历复用运动体的旋转拓扑和导数，每个候选面都从 t=0 的原姿态开始。
export function sweepSpinning(a: ConvexBody3D, b: ConvexBody3D, delta: Vector, spinA: Spin | undefined, spinB?: Spin): ConvexHit3D | null {
  const first = spinA?.shape ?? a
  const second = spinB?.shape ?? b
  const radius = a.radius + b.radius
  const offset: XYZ = [0, 0, 0]
  const normal: XYZ = [0, 0, 0]
  let depth = Infinity
  const axes = createAxisTest(first, second, offset, (n, low, high) => {
    const separation = Math.min(-low, high)
    if (separation < depth) {
      depth = separation
      const sign = -low < high ? -1 : 1
      set(normal, sign * n[0], sign * n[1], sign * n[2])
    }
    return true
  })

  // 固定当前分离轴。任意顶点对的间隙 g(s) ≥ g(0) + v·s − a·s²/2。
  // 取所有下界的最早正根；在它之前即使支撑点切换，该轴仍能分开两体。
  function safeStep(remaining: number) {
    const acceleration = (spinA?.projectMotion(normal) ?? 0) + (spinB?.projectMotion(normal) ?? 0)
    const travel = dot(delta, normal) + (spinA ? dot(spinA.velocity, spinA.center) : 0) - (spinB ? dot(spinB.velocity, spinB.center) : 0)
    const shift = dot(offset, normal) - radius
    let step = remaining
    for (const u of first.vertices) {
      const start = dot(u, normal) + shift
      const speed = travel + (spinA ? dot(u, spinA.velocity) : 0)
      for (const v of second.vertices) {
        const gap = start - dot(v, normal)
        const rate = speed - (spinB ? dot(v, spinB.velocity) : 0)
        if (gap + step * (rate - acceleration * step / 2) > 0) {
          continue
        }
        const root = Math.sqrt(rate * rate + 2 * acceleration * gap)
        if (!Number.isFinite(root) || !(gap > 0)) {
          throw new RangeError('Convex motion sweep lost precision')
        }
        // 接近匀速时用共轭式，避免负速度与平方根相消。
        step = Math.min(step, rate < 0 ? 2 * gap / (root - rate) : (root + rate) / acceleration)
      }
    }
    return step
  }

  // 无相对平移且转速绝对值相同（或仅一体旋转）时，一圈之后的姿态只会重复。
  const repeats = !delta[0] && !delta[1] && !delta[2] && (!spinA || !spinB || spinA.angle === spinB.angle)
  const end = repeats ? Math.min(1, 2 * Math.PI / (spinA ?? spinB)!.angle) : 1
  let time = 0
  for (let i = 0; i < 4096; i++) {
    difference(offset, a.position, b.position)
    add(offset, delta, time)
    spinA?.pose(time, offset, 1)
    spinB?.pose(time, offset, -1)
    checkVector(offset)
    depth = Infinity
    axes.fixed()
    if (radius) {
      axes.rounded()
    }
    if (!Number.isFinite(depth)) {
      throw new RangeError('Convex motion sweep lost precision')
    }
    if (depth >= -tolerance) {
      return { normal, time, depth: time ? 0 : Math.max(0, depth) }
    }
    if (time >= end) {
      return null
    }

    const step = safeStep(end - time)
    if (!(time + step > time)) {
      throw new RangeError('Convex motion sweep lost precision')
    }
    time += step
  }
  throw new RangeError('Convex motion sweep did not converge')
}

/**
 * 同时扫掠两个凸包或胶囊，返回首次接触，分离返回 null，不修改输入。
 * t ∈ [0,1] 时，点 p 的位置为 pivot + t·delta + R(axis,t·angle)·(p − pivot)。
 * 无旋转时沿用平移扫掠；旋转时按分离轴保守推进，轴向间隙 ≤ 1e-10 视为接触（含擦边）。
 * 非法运动、浮点精度不足或 4096 次推进未收敛时抛出 RangeError，不把未解区间当成未命中。
 */
export function sweepConvexMotion3D(a: ConvexBody3D, b: ConvexBody3D, motionA: ConvexMotion3D, motionB: ConvexMotion3D = {}): ConvexHit3D | null {
  checkVector(a.position)
  checkVector(b.position)
  const delta: XYZ = [0, 0, 0]
  difference(delta, motionA.delta ?? zero, motionB.delta ?? zero)
  checkVector(delta)
  const spinA = spinning(a, motionA.rotation)
  const spinB = spinning(b, motionB.rotation)
  if (!spinA && !spinB) {
    return sweepConvex3D(a, b, delta)
  }
  return sweepSpinning(a, b, delta, spinA, spinB)
}
