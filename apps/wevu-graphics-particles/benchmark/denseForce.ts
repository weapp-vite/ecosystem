import type { Force } from './denseTouch'

function canonical(value: number) {
  return Math.round(value * 1e9) / 1e9
}

/** 诊断组只统一外力输入的末位，避免不同宿主的三角函数误差改变后续接触顺序。 */
export function driveFlow(step: number, apply: (x: number, y: number, z: number) => void, diagnostic: boolean) {
  const phase = step / 60
  const x = 12 * Math.cos(phase * 4)
  const y = 12 * Math.sin(phase * 4)
  const z = 9 * Math.cos(phase * 3)
  if (diagnostic) {
    apply(canonical(x), canonical(y), canonical(z))
  }
  else {
    apply(x, y, z)
  }
}

interface Body {
  position: ArrayLike<number>
  velocity: ArrayLike<number>
  impulse?: (x: number, y: number, z: number) => void
}

/** 固定 60 Hz 下按速度误差施加阻尼牵引；限制速度与每步冲量，避免手指跳跃时穿墙。 */
export function applyForce(bodies: readonly Body[], input: Force, mask?: Uint8Array) {
  const selected = bodies[input.id]!
  if (!selected.impulse) {
    throw new Error('触摸交互需要 WASM')
  }
  const { kind, target } = input
  if (kind === 'drag') {
    const p = selected.position
    const v = selected.velocity
    const x = target[0] - p[0]!
    const y = target[1] - p[1]!
    const z = target[2] - p[2]!
    const speed = 16 / Math.max(1, Math.hypot(x, y, z))
    const ax = (x * speed - v[0]!) * 0.72
    const ay = (y * speed - v[1]!) * 0.72
    const az = (z * speed - v[2]!) * 0.72
    const scale = 1 / Math.max(1, Math.hypot(ax, ay, az) / 6)
    selected.impulse(ax * scale, ay * scale, az * scale)
    if (mask) {
      mask[input.id] = mask[input.id]! | (1 << input.slot)
    }
    return 1
  }
  const origin = kind === 'burst' ? selected.position : target
  let affected = 0
  for (let i = 0; i < bodies.length; i++) {
    const body = bodies[i]!
    const p = body.position
    const x = p[0]! - origin[0]!
    const y = p[1]! - origin[1]!
    const z = p[2]! - origin[2]!
    const squared = x * x + y * y + z * z
    if (squared < 1e-12 || squared >= 16) {
      continue
    }
    const d = Math.sqrt(squared)
    const strength = kind === 'burst' ? 12 / d - 3 : -0.45 * (1 - d / 4) / Math.max(1, d)
    body.impulse!(x * strength, y * strength, z * strength)
    if (mask) {
      mask[i] = mask[i]! | (1 << input.slot)
    }
    affected++
  }
  return affected
}
