import type { XYZ } from '../3d/rotationTypes'
import type { ConvexBody3D, ConvexHit3D } from '../studio/dynamics'
import type { Vector } from '../studio/dynamics/geometry'
import { add, dot, set } from '../3d/rigidMath'
import { createCapsule3D } from '../studio/dynamics'
import { checkVector } from '../studio/dynamics/geometry'

export interface FollowCameraOptions3D {
  /** 水平视角（弧度），零朝 +Z，正值转向 +X。 */
  yaw?: number
  /** 俯仰角（弧度），正值俯看，默认 0.32，限制在 ±1.4。 */
  pitch?: number
  /** 无遮挡时的跟随距离，默认 5 米，变焦范围 0.5 至 16 米。 */
  distance?: number
  /** 注视点相对角色中心的竖直偏移，默认 0.35 米。 */
  height?: number
  /** 镜头避障球半径，默认 0.2 米。 */
  radius?: number
}

export interface FollowCamera3D {
  readonly position: Vector
  /** 实际注视点；与镜头位置一样在每步原位更新。 */
  readonly target: Vector
  readonly yaw: number
  readonly pitch: number
  /** 当前镜头到注视点的距离；避障时可小于最小变焦距离。 */
  readonly distance: number
  /** 从注视点到期望机位的路径是否受阻，不包含离墙后的恢复过程。 */
  readonly occluded: boolean
  /** 按弧度增量环绕，下一次更新时重新定位。 */
  orbit: (deltaYaw: number, deltaPitch: number) => void
  /** 调整期望距离（米），正值拉远。 */
  zoom: (delta: number) => void
  /** 角色移动后更新镜头；零秒仍会检查遮挡。 */
  update: (seconds: number) => void
  /** 恢复初始视角和期望距离，按角色当前位置立即避障。 */
  reset: () => void
}

function clampPitch(angle: number) {
  return Math.max(-1.4, Math.min(1.4, angle))
}

function clampDistance(distance: number) {
  return Math.max(0.5, Math.min(16, distance))
}

/** 跟随原位移动的胶囊中心。cast 返回镜头球沿位移遇到的最近阻挡，不含被跟随角色。 */
export function createFollowCamera(
  target: Vector,
  cast: (body: ConvexBody3D, delta: Vector) => ConvexHit3D | null,
  options: FollowCameraOptions3D = {},
): FollowCamera3D {
  const { yaw: initialYaw = 0, pitch: initialPitch = 0.32, distance: initialDistance = 5, height = 0.35, radius = 0.2 } = options
  if (!Number.isFinite(initialYaw) || !Number.isFinite(initialPitch) || !Number.isFinite(height)
    || !Number.isFinite(initialDistance) || initialDistance <= 0) {
    throw new RangeError('Invalid follow camera settings')
  }
  const probe = createCapsule3D(radius, 0)
  const focus = probe.position
  const position: XYZ = [0, 0, 0]
  const delta: XYZ = [0, 0, 0]
  let yaw: number
  let pitch: number
  let desired: number
  let distance: number
  let occluded: boolean

  function aim() {
    const horizontal = desired * Math.cos(pitch)
    set(delta, -horizontal * Math.sin(yaw), desired * Math.sin(pitch), -horizontal * Math.cos(yaw))
  }

  function update(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < 0) {
      throw new RangeError('Invalid follow camera timestep')
    }
    checkVector(target)
    set(focus, target[0], target[1] + height, target[2])
    const hit = cast(probe, delta)
    // 起点相切且向外运动时不锁住镜头。收近不插值，否则快速靠墙时会穿墙。
    const blocked = hit && (hit.time > 0 || dot(hit.normal, delta) < -1e-12)
    const limit = blocked ? Math.max(0, desired * hit.time - 1e-7) : desired
    occluded = limit < desired
    if (limit <= distance + 1e-6) {
      distance = limit
    }
    else {
      // 按秒指数恢复；后台切回时最多推进 50 毫秒。
      distance += (limit - distance) * (1 - Math.exp(-12 * Math.min(seconds, 0.05)))
    }
    set(position, ...focus)
    add(position, delta, distance / desired)
  }

  function reset() {
    yaw = initialYaw % (2 * Math.PI)
    pitch = clampPitch(initialPitch)
    desired = clampDistance(initialDistance)
    distance = desired
    aim()
    update(0)
  }

  reset()
  return {
    position,
    target: focus,
    get yaw() { return yaw },
    get pitch() { return pitch },
    get distance() { return distance },
    get occluded() { return occluded },
    orbit(deltaYaw, deltaPitch) {
      if (!Number.isFinite(deltaYaw) || !Number.isFinite(deltaPitch)) {
        throw new RangeError('Invalid follow camera orbit')
      }
      yaw = (yaw + deltaYaw) % (2 * Math.PI)
      pitch = clampPitch(pitch + deltaPitch)
      aim()
    },
    zoom(delta) {
      if (!Number.isFinite(delta)) {
        throw new RangeError('Invalid follow camera zoom')
      }
      desired = clampDistance(desired + delta)
      aim()
    },
    update,
    reset,
  }
}
