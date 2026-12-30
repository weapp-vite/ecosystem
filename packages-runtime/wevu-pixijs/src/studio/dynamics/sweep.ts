import type { XYZ } from '../../3d/rotationTypes'
import type { ConvexBody3D, Vector } from './geometry'
import { add, difference, dot, set } from '../../3d/rigidMath'
import { createAxisTest, tolerance } from './axes'
import { checkVector } from './geometry'

export interface ConvexHit3D {
  /** 从第二体指向第一体的单位分离法线。 */
  normal: XYZ
  /** 首次接触的步长比例，初始相交或相切为 0。 */
  time: number
  /** 初始穿透时，第一体沿 normal 平移此距离即可脱离第二体。 */
  depth: number
}

const zero: Vector = [0, 0, 0]

/**
 * 求解固定朝向下的连续平移。delta 是本步第一体相对第二体的位移；不改变输入。
 * 凸包用连续分离轴精确裁剪时间区间。胶囊再用最近特征的支撑平面保守推进，
 * 保留之前的时间下界，避免高速通过细棱或把圆角当成尖角。
 */
export function sweepConvex3D(a: ConvexBody3D, b: ConvexBody3D, delta: Vector): ConvexHit3D | null {
  checkVector(a.position)
  checkVector(b.position)
  checkVector(delta)
  for (let i = 0; i < 3; i++) {
    const start = a.position[i]! - b.position[i]!
    const end = start + delta[i]!
    if (Math.min(start, end) + a.bounds[0][i]! > b.bounds[1][i]! + tolerance
      || Math.max(start, end) + a.bounds[1][i]! < b.bounds[0][i]! - tolerance) {
      return null
    }
  }
  const offset: XYZ = [0, 0, 0]
  difference(offset, a.position, b.position)
  const normal: XYZ = [0, 0, 0]
  let depth = Infinity
  let enter = 0
  let exit = 1
  let time = 0

  // 沿单位轴求两个投影区间重叠的时段。初始包含也要比较两侧脱离距离而非交集宽度。
  function clip(n: Vector, low: number, high: number) {
    const speed = dot(delta, n)
    if (low > tolerance || high < -tolerance) {
      const gap = low > 0 ? low : high
      if (gap * speed <= 0 || Math.abs(gap) > Math.abs(speed) * (exit - time) + tolerance) {
        return false
      }
      const bound = Math.min(exit, time + gap / speed)
      if (bound > enter) {
        enter = bound
        const sign = speed > 0 ? -1 : 1
        set(normal, sign * n[0], sign * n[1], sign * n[2])
      }
    }
    else if (time === enter && Math.min(-low, high) < depth) {
      depth = Math.min(-low, high)
      const sign = -low < high ? -1 : 1
      set(normal, sign * n[0], sign * n[1], sign * n[2])
    }
    if (speed !== 0) {
      exit = Math.min(exit, time + (speed > 0 ? high + tolerance : low - tolerance) / speed)
    }
    return enter <= exit
  }

  const axes = createAxisTest(a, b, offset, clip)
  if (!axes.fixed()) {
    return null
  }
  if (a.radius || b.radius) {
    let iterations = 0
    do {
      if (++iterations > 64) {
        throw new RangeError('Convex sweep did not converge')
      }
      time = enter
      if (time > 0) {
        // 推进下界的旧切面只近似接触方向；在最终圆角处重求法线。
        depth = tolerance
        difference(offset, a.position, b.position)
        add(offset, delta, time)
      }
      if (!axes.rounded()) {
        return null
      }
    } while (time !== enter)
  }
  return { time: enter, normal, depth: enter ? 0 : Math.max(0, depth) }
}

/** 静态窄相；包含相切，分离返回 null。 */
export function collideConvex3D(a: ConvexBody3D, b: ConvexBody3D): ConvexHit3D | null {
  return sweepConvex3D(a, b, zero)
}
