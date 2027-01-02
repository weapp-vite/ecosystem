import type { CharacterInput3D, CharacterOptions3D, ConvexBody3D, ConvexHit3D } from '../studio/dynamics'
import type { Vector } from '../studio/dynamics/geometry'
import type { SpatialBody3D, SpatialState } from './spatialBody'
import { add, difference, dot, set } from '../3d/rigidMath'
import { tolerance } from '../studio/dynamics/axes'
import { createCapsule3D } from '../studio/dynamics/geometry'
import { slide } from '../studio/dynamics/slide'
import { collideConvex3D, sweepConvex3D } from '../studio/dynamics/sweep'
import { coefficient, copy, toWorld, xyz } from './spatialBody'

export interface WalkerOptions3D extends CharacterOptions3D {
  /** 最大可登台阶高度，单位米。默认 0.32，设 0 关闭主动抬脚。 */
  stepHeight?: number
  /** 脱离移动平台时是否继承支点的速度，默认开启。 */
  inheritVelocity?: boolean
}
export interface Walker3D {
  readonly position: Vector
  readonly velocity: Vector
  readonly active: boolean
  readonly grounded: boolean
  readonly ground?: SpatialBody3D
  readonly groundNormal: Vector | null
  readonly ceiling: boolean
  /** 最近子步主动攀爬的高度。 */
  readonly climbed: number
  /** XZ 世界速度保持至下次输入。jump 为单次请求，不自动连跳。 */
  setInput: (input: CharacterInput3D) => void
  jump: () => void
}
type Bodies = ReadonlySet<SpatialState>
interface Block extends ConvexHit3D {
  support: SpatialState
}
const skin = 1e-7

export function sweepSpace(live: Bodies, body: ConvexBody3D, delta: Vector, skip?: SpatialState): Block | null {
  let nearest: Block | null = null
  for (const b of live) {
    if (b === skip) {
      continue
    }
    const hit = b.mesh ? b.mesh.sweep(body, delta, b.position, b.axes) : sweepConvex3D(body, b.shape!, delta)
    if (!hit || dot(hit.normal, delta) >= -1e-12) {
      continue
    }
    if (!nearest || hit.time < nearest.time || (hit.time === nearest.time && hit.normal[1] > nearest.normal[1])) {
      nearest = { time: hit.time, depth: hit.depth, normal: hit.normal, support: b }
    }
  }
  return nearest
}

export function walker(live: Bodies, options: WalkerOptions3D, gravityY: number) {
  const {
    radius,
    halfLength,
    stepHeight = 0.32,
    jumpSpeed = 5,
    maxSlope = Math.PI / 4,
    groundSnap = radius / 4,
    gravity = gravityY,
    inheritVelocity = true,
  } = options
  coefficient(stepHeight)
  coefficient(jumpSpeed)
  coefficient(groundSnap)
  coefficient(gravity)
  if (!(maxSlope >= 0 && maxSlope < Math.PI / 2)) {
    throw new RangeError('Expected a walkable slope below π/2')
  }
  const walkable = Math.max(1e-12, Math.cos(maxSlope) - 1e-12)
  const initial = copy(options.position)
  const body = createCapsule3D(radius, halfLength, { position: initial })
  const { position } = body
  const velocity = xyz()
  const delta = xyz()
  const push = xyz()
  const saved = xyz()
  const along = xyz()
  const lastFoot = xyz()
  const localFoot = xyz()
  const carry = xyz()
  const inertia = xyz()
  const normal = xyz()
  let active = true
  let ground: SpatialState | undefined
  let x = 0
  let z = 0
  let jump = false
  let ceiling = false
  let climbed = 0
  // 胶囊底心尚未越过棱时，前脚可暂时支撑在已验证的平踏面上。
  let reach = 0
  function cast(v: Vector, skip?: SpatialState) {
    return sweepSpace(live, body, v, skip)
  }
  function remember(base: SpatialState) {
    set(lastFoot, ...position)
    lastFoot[1] -= halfLength
    add(lastFoot, normal, -radius)
    difference(localFoot, lastFoot, base.position)
    const [i, j, k] = base.axes
    set(localFoot, dot(localFoot, i), dot(localFoot, j), dot(localFoot, k))
  }
  function rest(hit: Block) {
    ground = hit.support
    set(normal, ...hit.normal)
    remember(ground)
  }
  function probe(length: number) {
    set(push, 0, -length, 0)
    const hit = cast(push)
    if (!hit || hit.normal[1] < walkable) {
      return false
    }
    add(position, push, hit.time)
    rest(hit)
    reach = 0
    return true
  }
  function recover() {
    for (let i = 0; i < 4; i++) {
      let changed = false
      for (const b of live) {
        const hit = b.mesh ? b.mesh.collide(body, b.position, b.axes) : collideConvex3D(body, b.shape!)
        if (hit && hit.depth > tolerance) {
          add(position, hit.normal, hit.depth + skin)
          changed = true
        }
      }
      if (!changed) {
        break
      }
    }
  }
  function ride(dt: number) {
    carry.fill(0)
    if (!ground) {
      return
    }
    toWorld(carry, ground.axes, localFoot)
    add(carry, ground.position, 1)
    add(carry, lastFoot, -1)
    if (dot(carry, carry) < 1e-24) {
      carry.fill(0)
      return
    }
    const wall = cast(carry, ground)
    const time = wall?.time ?? 1
    add(position, carry, time)
    if (wall && wall.normal[1] < -0.5) {
      ceiling = true
    }
    const scale = time / dt
    set(carry, carry[0] * scale, carry[1] * scale, carry[2] * scale)
  }
  // 分别扫过头顶、抬脚后的前进路径和落脚点。额外探出一个半径只用于判断踏面，不额外增加水平位移。
  function stepOver(distance: number) {
    if (!stepHeight || distance <= skin) {
      return false
    }
    set(saved, ...position)
    set(push, 0, stepHeight + skin, 0)
    const roof = cast(push)
    const lift = roof ? push[1] * roof.time - skin : push[1]
    if (lift <= skin) {
      return false
    }
    position[1] += lift
    const look = Math.max(distance, radius + skin * 8)
    set(push, along[0] * look, 0, along[2] * look)
    if (cast(push)) {
      set(position, ...saved)
      return false
    }
    add(position, push, 1)
    set(push, 0, -lift - skin, 0)
    const land = cast(push)
    set(position, ...saved)
    if (!land || land.normal[1] < walkable) {
      return false
    }
    const rise = lift + push[1] * land.time
    if (rise <= skin || rise > stepHeight + 1e-9) {
      return false
    }
    position[1] += rise
    set(push, along[0] * distance, 0, along[2] * distance)
    if (cast(push)) {
      set(position, ...saved)
      return false
    }
    add(position, push, 1)
    climbed = rise
    reach = look - distance + skin
    rest(land)
    return true
  }
  function check() {
    if (!active) {
      throw new Error('Character is detached')
    }
  }
  function reset() {
    set(position, ...initial)
    velocity.fill(0)
    inertia.fill(0)
    carry.fill(0)
    x = z = climbed = reach = 0
    jump = ceiling = false
    ground = undefined
    recover()
    probe(2 * skin)
  }
  const actor: Walker3D = {
    position,
    velocity,
    get grounded() {
      return !!ground
    },
    get ground() {
      return ground
    },
    get groundNormal() {
      return ground ? normal : null
    },
    get active() {
      return active
    },
    get ceiling() {
      return ceiling
    },
    get climbed() {
      return climbed
    },
    setInput(input) {
      check()
      const { x: vx = 0, z: vz = 0 } = input
      if (!Number.isFinite(vx) || !Number.isFinite(vz)) {
        throw new RangeError('Invalid character velocity')
      }
      x = vx
      z = vz
      jump ||= !!input.jump
    },
    jump() {
      check()
      jump = true
    },
  }
  reset()
  function advance(dt: number) {
    ceiling = false
    climbed = 0
    ride(dt)
    recover()
    const ledge = reach > 0 && ground && x * along[0] + z * along[2] > 0
    if (!ledge) {
      ground = undefined
      reach = 0
    }
    probe(2 * skin)
    const start = ground
    const launching = jump && !!start
    jump = false
    if (start) {
      inertia.fill(0)
    }
    set(velocity, x + inertia[0], launching ? jumpSpeed : velocity[1], z + inertia[2])
    if (start && !launching) {
      slide(velocity, normal, walkable)
    }
    else {
      velocity[1] -= gravity * dt
      reach = 0
    }
    let remaining = dt
    for (let i = 0; i < 6 && remaining > 0; i++) {
      set(delta, velocity[0] * remaining, velocity[1] * remaining, velocity[2] * remaining)
      if (!dot(delta, delta)) {
        break
      }
      const hit = cast(delta)
      const time = hit?.time ?? 1
      add(position, delta, time)
      if (reach) {
        reach = Math.max(0, reach - time * dot(delta, along))
      }
      if (!hit) {
        break
      }
      remaining *= 1 - time
      const n = hit.normal
      if (n[1] < -0.5) {
        ceiling = true
      }
      if (start && !launching && n[1] < walkable && n[1] >= -skin && !reach) {
        const speed = Math.hypot(velocity[0], velocity[2])
        if (speed) {
          set(along, velocity[0] / speed, 0, velocity[2] / speed)
          if (stepOver(speed * remaining)) {
            velocity[1] = 0
            break
          }
        }
      }
      slide(velocity, n, walkable)
      if (start && !launching && n[1] < walkable && velocity[1] > 0) {
        slide(velocity, normal, walkable)
      }
    }
    if (!reach) {
      ground = undefined
    }
    if (!launching && (!reach || climbed)) {
      probe((start && !reach ? groundSnap : 0) + 2 * skin)
    }
    if (ground) {
      slide(velocity, normal, walkable)
      inertia.fill(0)
      if (reach) {
        remember(ground)
      }
    }
    else if (start && inheritVelocity) {
      set(inertia, carry[0], 0, carry[2])
      add(velocity, carry, 1)
    }
  }
  return {
    actor,
    reset,
    advance,
    remove() {
      active = false
      ground = undefined
    },
    detach(b: SpatialState) {
      if (ground === b) {
        ground = undefined
        reach = 0
      }
    },
  }
}
