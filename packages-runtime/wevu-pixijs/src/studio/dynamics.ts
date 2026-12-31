import type { XYZ } from '../3d/rotationTypes'
import type { ConvexBody3D, Vector } from './dynamics/geometry'
import type { ConvexHit3D } from './dynamics/sweep'
import type { TriangleMesh3D } from './surfaces/mesh'
import { add, dot, set } from '../3d/rigidMath'
import { tolerance } from './dynamics/axes'
import { createCapsule3D } from './dynamics/geometry'
import { collideConvex3D, sweepConvex3D } from './dynamics/sweep'

export { createCapsule3D, createConvexHull3D } from './dynamics/geometry'
export type { ConvexBody3D, ConvexPose3D } from './dynamics/geometry'
export { sweepConvexMotion3D } from './dynamics/motion'
export type { ConvexMotion3D } from './dynamics/motion'
export { collideConvex3D, sweepConvex3D } from './dynamics/sweep'
export type { ConvexHit3D } from './dynamics/sweep'

export interface CharacterOptions3D {
  /** 竖直胶囊中心。 */
  position: Vector
  radius: number
  /** 胶囊两球心间距的一半。 */
  halfLength: number
  /** 沿 -Y 的加速度大小，默认 9.81。 */
  gravity?: number
  /** 起跳速度，默认 5。 */
  jumpSpeed?: number
  /** 可行走的最大坡角（弧度），默认 π/4。 */
  maxSlope?: number
  /** 下坡时的最大贴地距离，默认半径的四分之一。 */
  groundSnap?: number
}

export interface CharacterInput3D {
  /** 世界空间 X、Z 方向的目标速度，单位为距离 / 秒。 */
  x?: number
  z?: number
  /** 本步请求起跳，仅在接地时生效。 */
  jump?: boolean
}

type Obstacles = readonly (ConvexBody3D | TriangleMesh3D)[]

export interface CharacterController3D {
  readonly body: ConvexBody3D
  readonly position: Vector
  readonly velocity: Vector
  readonly grounded: boolean
  readonly groundNormal: Vector | null
  /** 对静态凸体、三角网格或高度场推进一步（秒），返回本步第一次阻挡的碰撞信息。 */
  move: (seconds: number, obstacles: Obstacles, input?: CharacterInput3D) => ConvexHit3D | null
}

const skin = 1e-7

// 只接收阻挡本次位移的接触，避免靠墙或贴地起步被 time=0 的切触锁死。
function cast(body: ConvexBody3D, obstacles: Obstacles, delta: Vector) {
  let closest: ConvexHit3D | null = null
  for (const obstacle of obstacles) {
    const hit = 'sweep' in obstacle ? obstacle.sweep(body, delta, true) : sweepConvex3D(body, obstacle, delta)
    if (hit && (!closest || hit.time < closest.time) && dot(hit.normal, delta) < -1e-12) {
      closest = hit
    }
  }
  return closest
}

function slide(velocity: XYZ, n: Vector, walkable: number) {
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

/** 创建 Y 轴朝上的运动学角色。移动前修复初始穿透；连续扫掠后将剩余运动投到接触面。 */
export function createCharacterController3D(options: CharacterOptions3D): CharacterController3D {
  const { radius, halfLength, gravity = 9.81, jumpSpeed = 5, maxSlope = Math.PI / 4, groundSnap = radius / 4 } = options
  if (!(gravity >= 0 && jumpSpeed >= 0 && groundSnap >= 0 && maxSlope >= 0 && maxSlope < Math.PI / 2
    && Number.isFinite(gravity + jumpSpeed + groundSnap))) {
    throw new RangeError('Invalid character movement settings')
  }
  const body = createCapsule3D(radius, halfLength, options)
  const { position } = body
  const velocity: XYZ = [0, 0, 0]
  const delta: XYZ = [0, 0, 0]
  const walkable = Math.max(1e-12, Math.cos(maxSlope) - 1e-12)
  let ground: Vector | null = null

  function probe(obstacles: Obstacles, distance: number) {
    set(delta, 0, -distance, 0)
    const hit = cast(body, obstacles, delta)
    if (!hit || hit.normal[1] < walkable) {
      return null
    }
    add(position, delta, hit.time)
    return hit.normal
  }

  return {
    body,
    position,
    velocity,
    get grounded() { return ground !== null },
    get groundNormal() { return ground },
    move(seconds, obstacles, { x = 0, z = 0, jump = false } = {}) {
      if (!(seconds >= 0 && Number.isFinite(seconds) && Number.isFinite(x) && Number.isFinite(z))) {
        throw new RangeError('Invalid character step')
      }
      let first: ConvexHit3D | null = null
      for (let pass = 0; pass < 4; pass++) {
        let adjusted = false
        for (const obstacle of obstacles) {
          const hit = 'collide' in obstacle ? obstacle.collide(body) : collideConvex3D(body, obstacle)
          // 修正阈值与窄相一致；残留的小穿透也会把共面接缝误判成凸棱。
          if (hit && hit.depth > tolerance) {
            first ??= hit
            add(position, hit.normal, hit.depth + skin)
            adjusted = true
          }
        }
        if (!adjusted) {
          break
        }
      }
      ground = probe(obstacles, 2 * skin)
      const jumping = jump && ground !== null
      set(velocity, x, jumping ? jumpSpeed : velocity[1], z)
      if (ground && !jumping) {
        slide(velocity, ground, walkable)
      }
      else {
        velocity[1] -= gravity * seconds
      }
      let remaining = seconds
      for (let i = 0; i < 6 && remaining > 0; i++) {
        set(delta, velocity[0] * remaining, velocity[1] * remaining, velocity[2] * remaining)
        if (!dot(delta, delta)) {
          break
        }
        const hit = cast(body, obstacles, delta)
        add(position, delta, hit?.time ?? 1)
        if (!hit) {
          break
        }
        first ??= hit
        remaining *= 1 - hit.time
        slide(velocity, hit.normal, walkable)
        // 沿坡撞墙后水平速度已变，不能把原来的爬坡分量当成起跳速度。
        if (!jumping && velocity[1] > 0 && hit.normal[1] < walkable) {
          const support = probe(obstacles, 2 * skin)
          if (support) {
            slide(velocity, support, walkable)
          }
        }
      }
      const snap = ground && !jumping ? groundSnap : 0
      ground = probe(obstacles, snap + 2 * skin)
      if (ground) {
        slide(velocity, ground, walkable)
      }
      return first
    },
  }
}
