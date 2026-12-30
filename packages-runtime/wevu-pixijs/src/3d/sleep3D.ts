import type { Rotating, XYZ } from './rotationTypes'
import { dot } from './rigidMath'

export interface SleepOptions3D {
  /** 休眠线速度和角速度阈值，默认分别为 0.08 和 0.05。 */
  speed?: number
  angularSpeed?: number
  /** 整组连续静止秒数，默认 0.5。 */
  delay?: number
}

function root(b: Rotating): Rotating {
  while (b.parent) {
    b.parent = b.parent.parent ?? b.parent
    b = b.parent
  }
  return b
}

/** 动态接触连成一组，静态支撑面不连接两个独立堆叠。睡眠期间保留分组。 */
export function createSleep3D({ speed = 0.08, angularSpeed = 0.05, delay = 0.5 }: SleepOptions3D, gravity: XYZ) {
  const needsSupport = gravity.some(n => n !== 0)
  if (![speed, angularSpeed, delay].every(n => Number.isFinite(n) && n >= 0)) {
    throw new RangeError('Invalid sleep thresholds')
  }
  function wake(b: Rotating, bodies: Rotating[]) {
    b.idle = 0
    if (!b.sleeping) {
      return
    }
    const group = root(b)
    for (const other of bodies) {
      if (other.sleeping && (other === group || other.parent === group)) {
        other.parent = undefined
        other.supported = false
        other.sleeping = false
        other.idle = 0
      }
    }
  }
  function connect(a: Rotating, b: Rotating, bodies: Rotating[], normal?: XYZ) {
    if (a.sleeping) {
      wake(a, bodies)
    }
    if (b.sleeping) {
      wake(b, bodies)
    }
    if (!a.inverse || !b.inverse) {
      // 贴墙下落并不等于静态支撑；接触法线从 B 指向 A。
      if (!normal || dot(gravity, normal) * (a.inverse ? 1 : -1) < 0) {
        root(a.inverse ? a : b).supported = true
      }
      return
    }
    const x = root(a)
    const y = root(b)
    if (x !== y) {
      y.parent = x
      x.supported ||= y.supported
    }
  }
  function finish(bodies: Rotating[], dt: number) {
    for (const b of bodies) {
      if (b.inverse && !b.sleeping) {
        const group = root(b)
        if ((needsSupport && !group.supported) || dot(b.velocity, b.velocity) > speed * speed || dot(b.angularVelocity, b.angularVelocity) > angularSpeed * angularSpeed) {
          group.idle = -1
        }
        else if (b.idle < group.idle) {
          group.idle = b.idle
        }
      }
    }
    for (const b of bodies) {
      if (b.inverse && !b.sleeping) {
        const group = root(b)
        if (group === b) {
          b.idle = b.idle < 0 ? 0 : b.idle + dt
        }
      }
    }
    for (const b of bodies) {
      if (b.inverse && !b.sleeping) {
        const group = root(b)
        b.idle = group.idle
        if (b.idle > 0 && b.idle >= delay) {
          b.parent = group === b ? undefined : group
          b.sleeping = true
          b.velocity.fill(0)
          b.angularVelocity.fill(0)
          b.angularMomentum.fill(0)
        }
      }
    }
    for (const b of bodies) {
      if (!b.sleeping) {
        b.parent = undefined
        b.supported = false
      }
    }
  }
  return { wake, connect, finish }
}
