import type { PhysicsBody2D, PhysicsBodyOptions } from './physics'

export interface CollisionFilter2D {
  /** 自身所属类别位，默认 1。 */
  category?: number
  /** 可接触的类别位，默认全部。 */
  mask?: number
}

export type RigidBodyOptions = PhysicsBodyOptions & CollisionFilter2D & {
  angle?: number
  angularVelocity?: number
  fixedRotation?: boolean
  sensor?: boolean
  /** 连续检测与此物体的碰撞；默认冻结在步末朝向，可为世界启用 rotatingCcd。 */
  bullet?: boolean
}

export interface RigidBody2D extends PhysicsBody2D {
  readonly angle: number
  readonly angularVelocity: number
  readonly sleeping: boolean
  readonly category: number
  readonly mask: number
  readonly sensor: boolean
  readonly bullet: boolean
}

// 休眠组的内部环不能进入小程序 setData 或 JSON 序列化。
export const sleepNext = Symbol('sleepNext')

export type Rigid = { -readonly [K in keyof RigidBody2D]: RigidBody2D[K] } & {
  id: number
  inverse: number
  inertiaInverse: number
  friction: number
  restitution: number
  cos: number
  sin: number
  halfX: number
  halfY: number
  idle: number
  island: number
  [sleepNext]: Rigid | undefined
}

export interface Manifold {
  nx: number
  ny: number
  depth: number
  x: number
  y: number
}

export function finite(value: number) {
  if (!Number.isFinite(value)) {
    throw new RangeError('Expected a finite physics value')
  }
  return value
}

export function nonnegative(value: number) {
  if (finite(value) < 0) {
    throw new RangeError('Expected a nonnegative physics value')
  }
  return value
}

export function bits(value: number) {
  if (!Number.isInteger(value) || value < -0x80000000 || value > 0xFFFFFFFF) {
    throw new RangeError('Expected a 32-bit collision mask')
  }
  return value >>> 0
}

export function orient(body: Rigid, angle: number) {
  body.angle = finite(angle)
  body.cos = Math.cos(angle)
  body.sin = Math.sin(angle)
  if (body.shape === 'box') {
    const c = Math.abs(body.cos)
    const s = Math.abs(body.sin)
    body.halfX = (c * body.width + s * body.height) / 2
    body.halfY = (s * body.width + c * body.height) / 2
  }
}

export function makeBody(input: RigidBodyOptions, id: number): Rigid {
  const { shape, x, y, mass = 1, vx = 0, vy = 0, angle = 0, angularVelocity = 0, restitution = 0 } = input
  const circle = shape === 'circle'
  const width = circle ? input.radius * 2 : input.width
  const height = circle ? width : input.height
  if ((!circle && shape !== 'box') || !nonnegative(width) || !nonnegative(height) || nonnegative(restitution) > 1) {
    throw new RangeError('Invalid rigid body dimensions or restitution')
  }
  const inverse = nonnegative(mass) ? finite(1 / mass) : 0
  const inertiaInverse = !inverse || input.fixedRotation
    ? 0
    : finite(circle
        ? 8 * inverse / (width * width)
        : 12 * inverse / (width * width + height * height))
  const body: Rigid = {
    id,
    shape,
    width,
    height,
    mass,
    inverse,
    inertiaInverse,
    x: finite(x),
    y: finite(y),
    vx: finite(vx) && inverse ? vx : 0,
    vy: finite(vy) && inverse ? vy : 0,
    angle,
    angularVelocity: finite(angularVelocity) && inertiaInverse ? angularVelocity : 0,
    friction: nonnegative(input.friction ?? 0),
    restitution,
    category: bits(input.category ?? 1),
    mask: bits(input.mask ?? -1),
    sensor: input.sensor ?? false,
    bullet: input.bullet ?? false,
    sleeping: false,
    idle: 0,
    island: 0,
    [sleepNext]: undefined,
    halfX: width / 2,
    halfY: height / 2,
    cos: 1,
    sin: 0,
  }
  orient(body, angle)
  return body
}
