import type { XYZ } from '../3d/rotationTypes'
import type { Vector } from '../studio/dynamics/geometry'
import type { SpatialHooks } from './space'
import type { SpatialBody3D, SpatialState } from './spatialBody'
import { add, cross, difference, dot, set } from '../3d/rigidMath'
import { coefficient, copy, tensor, toWorld, xyz } from './spatialBody'
import { createWheelCast } from './wheelCast'

export interface WheelOptions3D {
  /** 相对质心的局部安装点，沿底盘的负 Y 轴探测。 */
  mount: Vector
  radius?: number
  /** 完全伸展时安装点到轮心的距离，单位米。 */
  restLength?: number
  /** 从完全伸展到限位的压缩行程，不能大于 restLength。 */
  travel?: number
  stiffness?: number
  damping?: number
  inertia?: number
  /** 与地面的 friction 相乘得到轮胎抓地系数。 */
  grip?: number
  /** 转向比例，后轮反向转向可用负值；默认不转向。 */
  steer?: number
  powered?: boolean
  handbrake?: boolean
}
export interface Wheel3D {
  readonly mount: Vector
  readonly center: Vector
  readonly radius: number
  readonly length: number
  readonly compression: number
  /** 当前轮胎转向角、滚动角和滚动角速度，弧度制。 */
  readonly steering: number
  readonly spin: number
  readonly angularSpeed: number
  /** 固定步开始时的命中；悬空时 ground 为空，接触向量和施力清零。 */
  readonly grounded: boolean
  readonly ground?: SpatialBody3D
  readonly point: Vector
  readonly normal: Vector
  readonly normalForce: number
  readonly driveForce: number
  readonly sideForce: number
  readonly slip: number
  readonly skid: boolean
}
export function positive(x: number) {
  if (!(Number.isFinite(x) && x > 0)) {
    throw new RangeError('Expected a positive vehicle parameter')
  }
  return x
}
function signed(n: number) {
  if (!Number.isFinite(n) || Math.abs(n) > 1) {
    throw new RangeError('Expected a wheel steering ratio between -1 and 1')
  }
  return n
}
export function createWheel(spec: WheelOptions3D, mass: number) {
  const radius = positive(spec.radius ?? 0.34)
  const rest = positive(spec.restLength ?? 0.39)
  const travel = positive(spec.travel ?? Math.min(0.24, rest))
  if (travel > rest) {
    throw new RangeError('Wheel travel exceeds the suspension length')
  }
  return {
    local: copy(spec.mount),
    mount: xyz(),
    center: xyz(),
    radius,
    rest,
    travel,
    spring: positive(spec.stiffness ?? mass * 125),
    damping: coefficient(spec.damping ?? mass * 16),
    inertia: positive(spec.inertia ?? mass * radius * radius * 0.05),
    grip: coefficient(spec.grip ?? 1),
    ratio: signed(spec.steer ?? 0),
    powered: spec.powered ?? true,
    parking: spec.handbrake ?? false,
    length: rest,
    compression: 0,
    steering: 0,
    spin: 0,
    angularSpeed: 0,
    grounded: false,
    ground: undefined as SpatialState | undefined,
    point: xyz(),
    normal: xyz(),
    normalForce: 0,
    driveForce: 0,
    sideForce: 0,
    slip: 0,
    skid: false,
    impulse: xyz(),
  }
}
type Wheel = ReturnType<typeof createWheel>
export function wheelPose(w: Wheel, b: SpatialState) {
  toWorld(w.mount, b.axes, w.local)
  add(w.mount, b.position, 1)
  set(w.center, ...w.mount)
  add(w.center, b.axes[1], -w.length)
}
export function unload(w: Wheel) {
  w.length = w.rest
  w.compression = 0
  w.ground = undefined
  w.grounded = w.skid = false
  w.normalForce = w.driveForce = w.sideForce = w.slip = 0
  w.point.fill(0)
  w.normal.fill(0)
  w.impulse.fill(0)
}
export interface DriveState {
  steering: number
  throttle: number
  brake: number
  handbrake: number
  torque: number
  brakeTorque: number
  maxSpeed: number
  resistance: number
}
function spin(w: Wheel, omega: number, brake: number, dt: number) {
  w.angularSpeed = Math.sign(omega) * Math.max(0, Math.abs(omega) - brake / w.inertia)
  w.spin = (w.spin + w.angularSpeed * dt) % (2 * Math.PI)
}

/** 同一步先采样所有接触点的相对速度，再成对施加冲量，避免左、右轮更新顺序产生偏航。 */
export function createTireSolver() {
  const cast = createWheelCast()
  const down = xyz()
  const offsetA = xyz()
  const offsetB = xyz()
  const velocity = xyz()
  const spinVelocity = xyz()
  const forward = xyz()
  const lateral = xyz()
  const torque = xyz()
  const out = xyz()
  function inverseMass(b: SpatialState, r: XYZ, axis: XYZ) {
    if (!b.inverse) {
      return 0
    }
    cross(torque, r, axis)
    tensor(b.axes, b.inverseInertia, torque, out)
    return b.inverse + dot(torque, out)
  }
  return (
    w: Wheel,
    car: SpatialState,
    drive: DriveState,
    count: number,
    bodies: readonly SpatialState[],
    dt: number,
    disabled: SpatialHooks['disabled'],
  ) => {
    unload(w)
    w.steering = drive.steering * w.ratio
    const up = car.axes[1]
    set(down, -up[0], -up[1], -up[2])
    const { radius, inertia } = w
    const power = w.powered ? drive.throttle : 0
    const fade = Math.max(0, 1 - Math.max(0, w.angularSpeed * radius * Math.sign(power)) / drive.maxSpeed)
    const free = w.angularSpeed + (power * drive.torque * fade * dt) / inertia
    let brake = Math.max(drive.brake, w.parking ? drive.handbrake : 0) * drive.brakeTorque * dt
    const hit = cast(bodies, car, w.mount, down, w.rest + radius, disabled)
    const cosine = hit ? dot(hit.normal, up) : 0
    if (!hit || cosine < 0.15) {
      spin(w, free, brake, dt)
      return
    }
    const { body: ground, normal: n, point: p } = hit
    w.grounded = true
    w.ground = ground
    set(w.normal, ...n)
    set(w.point, ...p)
    const depth = Math.max(0, w.rest + radius - hit.distance)
    w.compression = Math.min(depth, w.travel)
    w.length = w.rest - w.compression
    difference(offsetA, p, car.position)
    difference(offsetB, p, ground.position)
    difference(velocity, car.velocity, ground.velocity)
    cross(spinVelocity, car.angularVelocity, offsetA)
    add(velocity, spinVelocity, 1)
    cross(spinVelocity, ground.angularVelocity, offsetB)
    add(velocity, spinVelocity, -1)
    // 限位后渐进提高刚度。阻尼只抵抗伸缩，任何情况下悬架都不能拉住路面。
    const load = w.spring * (w.compression + 4 * (depth - w.compression)) - (w.damping * dot(velocity, n)) / cosine
    w.normalForce = Math.max(0, load)
    if (!w.normalForce) {
      spin(w, free, brake, dt)
      return
    }
    const jn = w.normalForce * dt
    add(w.impulse, n, jn)
    // 轮胎接触平面：转向后的纵轴投到坡面上，横轴与它正交。
    const c = Math.cos(w.steering)
    const s = Math.sin(w.steering)
    forward.fill(0)
    add(forward, car.axes[2], c)
    add(forward, car.axes[0], s)
    cross(lateral, n, forward)
    const l = Math.sqrt(dot(lateral, lateral))
    set(lateral, lateral[0] / l, lateral[1] / l, lateral[2] / l)
    cross(forward, lateral, n)
    const v = dot(velocity, forward)
    const side = dot(velocity, lateral)
    // 轴向有效质量包含两端偏心力矩。挂在同一底盘上的车轮按份承担制动，防止低速过零反冲。
    const shared = (car.inverse + ground.inverse) * count
    const k = Math.max(shared, inverseMass(car, offsetA, forward) + inverseMass(ground, offsetB, forward))
    const ks = Math.max(shared, inverseMass(car, offsetA, lateral) + inverseMass(ground, offsetB, lateral))
    brake += drive.resistance * jn * radius
    const locked = inertia * free + (v * radius) / k
    const resisted = Math.max(-brake, Math.min(brake, locked))
    w.slip = free * radius - v
    let longitudinal = (w.slip - (resisted * radius) / inertia) / (k + (radius * radius) / inertia)
    let transverse = (-side * Math.min(1, dt * 48)) / ks
    const budget = jn * w.grip * ground.friction
    const demand = longitudinal * longitudinal + transverse * transverse
    if (demand > budget * budget) {
      const scale = budget / Math.sqrt(demand)
      longitudinal *= scale
      transverse *= scale
      w.skid = true
    }
    w.driveForce = longitudinal / dt
    w.sideForce = transverse / dt
    add(w.impulse, forward, longitudinal)
    add(w.impulse, lateral, transverse)
    spin(w, free - (radius * longitudinal) / inertia, brake, dt)
  }
}
