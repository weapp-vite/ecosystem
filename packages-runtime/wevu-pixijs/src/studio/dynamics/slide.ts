import type { XYZ } from '../../3d/rotationTypes'
import type { Vector } from './geometry'
import { add, dot } from '../../3d/rigidMath'

export function slide(velocity: XYZ, n: Vector, walkable: number) {
  const horizontal = n[0] * velocity[0] + n[2] * velocity[2]
  if (n[1] >= walkable) {
    // 保持水平输入，不把落地速度转成沿坡的额外冲量。
    velocity[1] = -horizontal / n[1]
    return
  }
  if (n[1] > 0 && horizontal < 0) {
    // 陡坡阻止向上的攀爬，保留沿等高线输入和重力引起的下滑。
    const amount = horizontal / (n[0] * n[0] + n[2] * n[2])
    velocity[0] -= amount * n[0]
    velocity[2] -= amount * n[2]
  }
  add(velocity, n, -Math.min(0, dot(velocity, n)))
}
