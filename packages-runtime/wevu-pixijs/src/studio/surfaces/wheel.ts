import type { XYZ } from '../../3d/rotationTypes'
import type { Vector } from '../dynamics/geometry'
import type { RaySurface3D, SurfaceRayHit3D } from './ray'
import { add, cross, dot, set } from '../../3d/rigidMath'
import { checkVector } from '../dynamics/geometry'

export interface WheelOptions3D {
  radius: number
  /** 沿世界 -Y 的最大悬挂长度，不含轮胎。 */
  restLength: number
  /** 弹簧刚度及阻尼系数，分别为 N/m 和 N·s/m。 */
  stiffness: number
  damping: number
  /** 纵横向合用的库仑摩擦系数。 */
  friction: number
  /** 车轮转动惯量（kg·m²）。 */
  inertia: number
  /** 此轮承担的底盘等效质量（kg）。 */
  mass: number
  angularVelocity?: number
}

export interface WheelInput3D {
  /** 悬挂安装点的世界坐标和世界速度，含底盘转动引起的速度。 */
  mount: Vector
  velocity: Vector
  /** 水平行驶方向，忽略 Y。 */
  forward: Vector
  /** 有符号驱动扭矩与非负制动扭矩（N·m）。 */
  driveTorque?: number
  brakeTorque?: number
}

export interface RaycastWheel3D {
  readonly center: Vector
  readonly compression: number
  readonly angularVelocity: number
  readonly angle: number
  readonly contact: SurfaceRayHit3D | null
  /** 本步底盘所受合力（N），含弹簧、阻尼、驱动和侧向摩擦。 */
  readonly force: Vector
  /** 更新车轮并返回 force；结果向量与接触数据在下一次调用时复用。底盘由调用方积分。 */
  step: (seconds: number, surface: RaySurface3D, input: WheelInput3D) => Vector
}

const down: Vector = [0, -1, 0]

/** 创建独立射线车轮。轮胎离地时仅受驱动和制动扭矩，不给底盘施力。 */
export function createRaycastWheel3D(options: WheelOptions3D): RaycastWheel3D {
  const { radius, restLength, stiffness, damping, friction, inertia, mass, angularVelocity = 0 } = options
  if (!(radius > 0 && restLength > 0 && stiffness > 0 && damping >= 0 && friction >= 0 && inertia > 0 && mass > 0
    && Number.isFinite(radius + restLength + stiffness + damping + friction + inertia + mass) && Number.isFinite(angularVelocity))) {
    throw new RangeError('Invalid wheel configuration')
  }
  const center: XYZ = [0, 0, 0]
  const force: XYZ = [0, 0, 0]
  const tangent: XYZ = [0, 0, 0]
  const lateral: XYZ = [0, 0, 0]
  const hit: SurfaceRayHit3D = { distance: 0, triangle: -1, point: [0, 0, 0], normal: [0, 0, 0] }
  let contact: SurfaceRayHit3D | null = null
  let compression = 0
  let angle = 0
  let omega = angularVelocity
  return {
    center,
    force,
    get compression() { return compression },
    get angularVelocity() { return omega },
    get angle() { return angle },
    get contact() { return contact },
    step(seconds, surface, { mount, velocity, forward, driveTorque = 0, brakeTorque = 0 }) {
      checkVector(mount)
      checkVector(velocity)
      checkVector(forward)
      if (!(seconds >= 0 && brakeTorque >= 0 && Number.isFinite(seconds + brakeTorque) && Number.isFinite(driveTorque) && (forward[0] || forward[2]))) {
        throw new RangeError('Invalid wheel step')
      }
      contact = surface.raycast(mount, down, restLength + radius, hit)
      if (contact && contact.normal[1] <= 1e-8) {
        // 擦过竖直侧面或射线从实体内部射出，不能作为支撑面。
        contact = null
      }
      compression = contact ? Math.min(restLength, restLength + radius - contact.distance) : 0
      set(center, mount[0], mount[1] - restLength + compression, mount[2])
      set(force, 0, 0, 0)
      omega += seconds * driveTorque / inertia
      const brake = seconds * brakeTorque / inertia
      if (contact) {
        const n = contact.normal
        const load = Math.max(0, stiffness * compression - damping * dot(velocity, n) / n[1])
        add(force, n, load)
        if (load && seconds) {
          set(tangent, forward[0], -(forward[0] * n[0] + forward[2] * n[2]) / n[1], forward[2])
          const length = Math.hypot(...tangent)
          set(tangent, tangent[0] / length, tangent[1] / length, tangent[2] / length)
          cross(lateral, n, tangent)
          // 无滑动约束同时改变轮速和车速。按两者总动量求锁轮所需制动量，避免过制动反向。
          const speed = dot(velocity, tangent)
          const stop = omega + mass * speed * radius / inertia
          const resisted = omega - Math.max(-brake, Math.min(brake, stop))
          const longitudinal = (resisted * radius - speed) / (1 / mass + radius * radius / inertia)
          const side = -mass * dot(velocity, lateral)
          const magnitude = Math.hypot(longitudinal, side)
          const scale = magnitude ? Math.min(1, friction * load * seconds / magnitude) : 0
          add(force, tangent, longitudinal * scale / seconds)
          add(force, lateral, side * scale / seconds)
          omega -= longitudinal * scale * radius / inertia
        }
      }
      omega -= Math.max(-brake, Math.min(brake, omega))
      angle += seconds * omega
      return force
    },
  }
}
