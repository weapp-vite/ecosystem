import { check, integer } from '../../3d/gltf'

/** 起始朝向坐标系中的平移和 XYZW 单位四元数。 */
export interface RootMotion3D {
  translation: number[]
  rotation: number[]
}

export function rigid(): RootMotion3D {
  return { translation: [0, 0, 0], rotation: [0, 0, 0, 1] }
}

export function normalize(q: number[]) {
  const length = Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!)
  check(length > 0 && Number.isFinite(length), 'rotation')
  for (let i = 0; i < 4; i++) {
    q[i] = q[i]! / length
  }
}

function product(out: number[], a: number[], b: number[], inverse = false) {
  const sign = inverse ? -1 : 1
  const x = a[0]! * sign
  const y = a[1]! * sign
  const z = a[2]! * sign
  const w = a[3]!
  const u = b[0]!
  const v = b[1]!
  const s = b[2]!
  const t = b[3]!
  out[0] = w * u + x * t + y * s - z * v
  out[1] = w * v + y * t + z * u - x * s
  out[2] = w * s + z * t + x * v - y * u
  out[3] = w * t - x * u - y * v - z * s
  normalize(out)
}

const identity = [0, 0, 0, 1]

/** 覆盖走最短弧；叠加在当前局部姿态右侧乘入相对绑定姿态的旋转。 */
export function mixRotation(out: number[], value: number[], rest: number[], weight: number, additive: boolean) {
  normalize(value)
  if (!additive && weight === 1) {
    for (let i = 0; i < 4; i++) {
      out[i] = value[i]!
    }
    return
  }
  if (additive) {
    product(value, rest, value, true)
  }
  const from = additive ? identity : out
  let dot = 0
  for (let i = 0; i < 4; i++) {
    dot += from[i]! * value[i]!
  }
  let left = 1 - weight
  let right = weight
  if (Math.abs(dot) < 0.9995) {
    const angle = Math.acos(Math.abs(dot))
    const divisor = Math.sin(angle)
    left = Math.sin(left * angle) / divisor
    right = Math.sin(right * angle) / divisor
  }
  if (dot < 0) {
    right = -right
  }
  for (let i = 0; i < 4; i++) {
    value[i] = left * from[i]! + right * value[i]!
  }
  if (additive) {
    product(out, out, value)
  }
  else {
    normalize(value)
    for (let i = 0; i < 4; i++) {
      out[i] = value[i]!
    }
  }
}

// out 可复用任一输入。relative 求 inverse(a) × b，普通合成求 a × b。
export function compose(out: RootMotion3D, a: RootMotion3D, b: RootMotion3D, relative = false) {
  const q = a.rotation
  const p = a.translation
  const x = b.translation[0]! - (relative ? p[0]! : 0)
  const y = b.translation[1]! - (relative ? p[1]! : 0)
  const z = b.translation[2]! - (relative ? p[2]! : 0)
  const tx = 2 * (q[1]! * z - q[2]! * y)
  const ty = 2 * (q[2]! * x - q[0]! * z)
  const tz = 2 * (q[0]! * y - q[1]! * x)
  const w = relative ? -q[3]! : q[3]!
  out.translation[0] = x + w * tx + q[1]! * tz - q[2]! * ty + (relative ? 0 : p[0]!)
  out.translation[1] = y + w * ty + q[2]! * tx - q[0]! * tz + (relative ? 0 : p[1]!)
  out.translation[2] = z + w * tz + q[0]! * ty - q[1]! * tx + (relative ? 0 : p[2]!)
  product(out.rotation, q, b.rotation, relative)
}

/** 用平方求幂跨越完整周期；下一圈的位移跟随上一圈的朝向。 */
export function appendCycles(out: RootMotion3D, cycle: RootMotion3D, count: number) {
  check(integer(count), 'root motion cycles')
  while (count > 0) {
    if (count % 2) {
      compose(out, out, cycle)
    }
    count = Math.floor(count / 2)
    if (count) {
      compose(cycle, cycle, cycle)
    }
  }
}
