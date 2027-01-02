import type { SpatialBody3D } from '@wevu/pixijs'
import type { TrailView } from './draw.ts'
import { createCharacterWorld3D } from '@wevu/pixijs'
import { box } from '../cosmos/lab.ts'

export const routes = ['阶梯', '山坡', '跳跃', '浮台']
export const directions = ['左移', '向前', '停步', '后退', '右移']
export const hints = [
  '向前走上 24 cm 台阶。最高可抬脚 32 cm，前方红墙需要跳跃。',
  '前段缓坡可步行。超过 40° 的陡坡会阻挡上行，可转身下坡。',
  '原地跳跃，再向前走一秒到低顶下跳跃，对比最高点。',
  '停步跟随平移和旋转。跳离平台后保留支点速度。',
]
const dt = 1 / 120
export function createTrail(mode: number) {
  if (!Number.isInteger(mode) || mode < 0 || mode >= routes.length) {
    throw new RangeError('Unknown trail')
  }
  const world = createCharacterWorld3D({ step: dt })
  const pieces: TrailView['pieces'][number][] = []
  function block(kind: TrailView['pieces'][number]['kind'], x: number, y: number, z: number, w: number, h: number, d: number) {
    const body = world.addHull({
      points: box(1).map(([a, b, c]) => [(a * w) / 2, (b * h) / 2, (c * d) / 2] as const),
      mass: 0,
      position: [x, y, z],
    })
    pieces.push({ body, kind })
  }
  function ramp(z: number, end: number, base: number, top: number) {
    const body = world.addMesh({ positions: [-3, base, z, 3, base, z, -3, top, end, 3, top, end], indices: [0, 2, 1, 1, 2, 3] })
    pieces.push({ body, kind: 'ramp' })
  }
  let platform: SpatialBody3D | undefined
  if (mode !== 3) {
    block('floor', 0, -0.25, 5, 6, 0.5, 20)
  }
  if (mode === 0) {
    for (let i = 0; i < 4; i++) {
      const height = 0.24 * (i + 1)
      block('step', 0, height / 2, 1.8 + i * 1.25, 5.8, height, 1.25)
    }
    block('goal', 0, 0.48, 7.0875, 5.8, 0.96, 1.825)
    block('wall', 0, 0.83, 8.6, 5.8, 1.66, 1.2)
    block('wall', -2.6, 1.5, 1, 0.28, 3, 7)
  }
  else if (mode === 1) {
    ramp(1, 5, 0, 1.6)
    block('goal', 0, 0.8, 6, 6, 1.6, 2)
    ramp(7, 10, 1.6, 5.5)
  }
  else if (mode === 2) {
    block('roof', 0, 2.44, 4, 4.4, 0.3, 3.4)
    block('wall', 2.12, 1.15, 4, 0.16, 2.3, 3.4)
    block('wall', -2.12, 1.15, 4, 0.16, 2.3, 3.4)
    block('goal', 0, 0.095, 8, 4, 0.19, 2)
  }
  else {
    platform = world.addMesh({
      positions: [-2, 0, -2, 2, 0, -2, -2, 0, 2, 2, 0, 2, -2, -0.36, -2, 2, -0.36, -2, -2, -0.36, 2, 2, -0.36, 2],
      indices: [0, 2, 1, 1, 2, 3, 0, 1, 4, 4, 1, 5, 1, 3, 5, 3, 7, 5, 3, 2, 7, 2, 6, 7, 2, 0, 6, 0, 4, 6],
      velocity: [0, 0, 1.5],
      angularVelocity: [0, 0.42, 0],
    })
    pieces.push({ body: platform, kind: 'lift' })
    block('goal', 0, -0.3, 11.5, 6, 0.6, 2.8)
    block('floor', 0, -2.3, 4, 9, 0.6, 20)
  }
  const actor = world.addCharacter({
    position: [platform ? -0.75 : 0, 0.9, 0],
    radius: 0.32,
    halfLength: 0.58,
    stepHeight: 0.32,
    groundSnap: 0.16,
    maxSlope: (40 * Math.PI) / 180,
    jumpSpeed: 5,
  })
  const camera = world.createCamera(actor, { distance: 4.4, height: 0.28, pitch: 0.34 })
  let direction = mode === 3 ? 2 : 1
  let heading = 0
  let stride = 0
  let climbs = 0
  let bumps = 0
  let landed = 0
  let peak = 0
  let air = false
  function direct(i: number) {
    if (!Number.isInteger(i) || i < 0 || i >= directions.length) {
      throw new RangeError('Invalid movement')
    }
    direction = i
    const x = i === 0 ? -3 : i === 4 ? 3 : 0
    const z = i === 1 ? 3 : i === 3 ? -3 : 0
    if (x || z) {
      heading = Math.atan2(x, z)
    }
    actor.setInput({ x, z })
  }
  function reset() {
    world.reset()
    heading = stride = climbs = bumps = landed = peak = 0
    air = false
    direct(mode === 3 ? 2 : 1)
  }
  direct(direction)
  function step() {
    if (platform && world.tick % 600 === 0) {
      world.setVelocity(platform, [0, 0, world.tick % 1200 === 0 ? 1.5 : -1.5])
    }
    const [x, , z] = actor.position
    world.step()
    if (actor.climbed > 0) {
      climbs++
    }
    if (actor.ceiling) {
      bumps++
    }
    if (actor.grounded) {
      if (air) {
        landed++
      }
      air = false
      if (direction !== 2) {
        stride += Math.hypot(actor.position[0] - x, actor.position[2] - z) * 4.1
      }
    }
    else {
      air = true
    }
    peak = Math.max(peak, actor.position[1] - 0.9)
    if (actor.position[1] < -4) {
      reset()
    }
  }
  function steps(n: number) {
    for (let i = 0; i < n; i++) {
      step()
    }
  }
  function jump() {
    actor.jump()
  }
  function report() {
    const [x, y, z] = actor.position
    const ground = actor.grounded
    const normal = actor.groundNormal
    const slope = normal ? (Math.acos(Math.min(1, normal[1])) * 180) / Math.PI : 0
    const height = y - 0.9
    const riding = !!platform && actor.ground === platform
    const status = !world.tick
      ? '就绪'
      : riding
        ? '随台移动'
        : !ground
            ? actor.velocity[1] > 0
              ? '上升'
              : '下落'
            : direction === 2
              ? '站立'
              : Math.hypot(actor.velocity[0], actor.velocity[2]) < 0.01
                ? '受阻'
                : '行走'
    const metric
      = mode === 0
        ? `登阶 ${climbs} 次`
        : mode === 1
          ? `坡角 ${slope.toFixed(1)}°`
          : mode === 2
            ? `顶碰 ${bumps} 次 · 落地 ${landed} 次`
            : riding
              ? '已随台'
              : '已离台'
    return {
      mode,
      tick: world.tick,
      direction,
      x,
      y,
      z,
      ground,
      riding,
      climbs,
      bumps,
      landed,
      peak,
      slope,
      status,
      metric,
      occluded: camera.occluded,
      distance: camera.distance,
      yaw: camera.yaw,
      height: `${Math.abs(height) < 0.005 ? '0.00' : height.toFixed(2)} m`,
      length: `${camera.distance.toFixed(2)} m`,
      travel: `${Math.abs(z) < 0.005 ? '0.00' : z.toFixed(2)} m`,
      high: `${peak.toFixed(2)} m`,
    }
  }
  return {
    mode,
    world,
    actor,
    camera,
    pieces,
    get heading() {
      return heading
    },
    get stride() {
      return stride
    },
    direct,
    jump,
    step,
    steps,
    report,
    reset,
    dispose: world.dispose,
  }
}
