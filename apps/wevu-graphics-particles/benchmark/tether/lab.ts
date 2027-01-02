import type { SpatialBody3D, SpatialJoint, SpatialSoftBody } from '@wevu/pixijs'
import type { V3 } from '../cosmos/lab.ts'
import { createAdvancedWorld3D } from '@wevu/pixijs'
import { box as cube, shell } from '../cosmos/lab.ts'

export const titles = ['薄壁竞速', '折翼晶体', '双软体对撞', '悬索断裂']
export const hints = [
  '两枚弹体一步飞行 4.9 米。青色可切换检测方式，橙色只在步末检测。',
  '两翼共享固定中面。绿色与紫色尖端互相靠拢，同单元邻点不互斥。',
  '两块软体迎面相撞。关闭组间碰撞，可观察它们穿过彼此。',
  '轻推只让摆锤晃动。过载后绳索断开，摆锤保留未被吸收的速度。',
]
export const controls = ['发射', '折叠', '对撞', '施加过载']
const dt = 1 / 120
const cyan = '#63e4df'
const orange = '#ffa766'
const violet = '#ac94ff'
const cells = [
  [0, 1, 3, 7],
  [0, 3, 2, 7],
  [0, 2, 6, 7],
  [0, 6, 4, 7],
  [0, 4, 5, 7],
  [0, 5, 1, 7],
] as const
export interface Layer {
  points: readonly V3[]
  indices: readonly number[]
  tint: string
}
export interface Link {
  from: V3
  to: V3
  tint: string
}
export function createExperiment(mode: number, enabled = true) {
  if (!Number.isInteger(mode) || mode < 0 || mode >= titles.length) {
    throw new RangeError('Unknown experiment')
  }
  const world = createAdvancedWorld3D({ step: dt, gravity: [0, mode === 3 ? -9.81 : 0, 0], softCollisions: enabled, iterations: 5 })
  const colors = new Map<SpatialBody3D, string>()
  const layers: Layer[] = []
  const links: Link[] = []
  let bullet: SpatialBody3D | undefined,
    plain: SpatialBody3D | undefined,
    anchor: SpatialBody3D | undefined,
    bob: SpatialBody3D | undefined,
    joint: SpatialJoint | undefined
  let gel: SpatialSoftBody | undefined, other: SpatialSoftBody | undefined
  let marker: { point: V3, normal: V3 } | undefined
  let time = -1
  let stops = 0
  let self = 0
  let between = 0
  let broken = 0
  let breakTick = 0
  let peak = 0
  if (mode === 0) {
    const barrier = world.addMesh({
      positions: [0, 0, -1, 0, 3.4, -1, 0, 3.4, 1, 0, 0, 1],
      indices: [0, 1, 2, 0, 2, 3],
      restitution: 0.88,
    })
    colors.set(barrier, '#a6bcff')
    const spec = { points: cube(0.23), velocity: [588, 0, 0] as const, restitution: 0.88, friction: 0 }
    bullet = world.addHull({ ...spec, position: [-2.55, 2.34, 0], continuous: enabled })
    plain = world.addHull({ ...spec, position: [-2.55, 0.87, 0] })
    colors.set(bullet, cyan)
    colors.set(plain, orange)
  }
  else if (mode === 1) {
    gel = world.addSoftBody({
      positions: [
        [0, 0.15, -0.9],
        [0, 3, -0.8],
        [0, 1.25, 1.25],
        [-1.52, 1.48, 0],
        [1.52, 1.48, 0],
      ],
      pinned: [0, 1, 2],
      tetrahedra: [
        [0, 1, 2, 3],
        [2, 1, 0, 4],
      ],
      radius: 0.27,
      stiffness: 0.00001,
      volumeStiffness: 0.00001,
      iterations: 1,
      restitution: 0.76,
      damping: 0.04,
      selfCollision: enabled,
    })
    layers.push(
      { points: gel.positions, indices: [0, 1, 3, 1, 2, 3, 2, 0, 3], tint: cyan },
      { points: gel.positions, indices: [1, 0, 4, 2, 1, 4, 0, 2, 4], tint: violet },
    )
  }
  else if (mode === 2) {
    const config = {
      tetrahedra: cells,
      radius: 0.09,
      iterations: 4,
      stiffness: 0.15,
      volumeStiffness: 0.65,
      restitution: 0.84,
      friction: 0.08,
      damping: 0.1,
    }
    gel = world.addSoftBody({ ...config, positions: cube(0.66, -1.92, 1.45) })
    other = world.addSoftBody({ ...config, positions: cube(0.66, 1.92, 1.45) })
    layers.push({ points: gel.positions, indices: shell, tint: cyan }, { points: other.positions, indices: shell, tint: orange })
  }
  else {
    anchor = world.addHull({ points: cube(0.145), mass: 0, position: [-0.8, 3, 0] })
    bob = world.addHull({ points: cube(0.44), mass: 1, position: [-0.8, 1.2, 0], restitution: 0.45 })
    const plate = world.addMesh({ positions: [-4, 0, -2, 4, 0, -2, 4, 0, 2, -4, 0, 2], indices: [0, 2, 1, 0, 3, 2], restitution: 0.5 })
    joint = world.addJoint(anchor, bob, { type: 'rope', length: 1.8, ...(enabled ? { breakImpulse: 2.5 } : {}) })
    colors.set(anchor, orange)
    colors.set(bob, cyan)
    colors.set(plate, '#5479a6')
    links.push({ from: anchor.position, to: bob.position, tint: '#ffda80' })
  }
  function reset() {
    world.reset()
    stops = self = between = broken = breakTick = peak = 0
    time = -1
    marker = undefined
    if (mode === 1) {
      gel!.impulse([5.4, 0, 0], 3)
      gel!.impulse([-5.4, 0, 0], 4)
    }
    if (mode === 2) {
      gel!.impulse([3.2, 0, 0])
      other!.impulse([-3.2, 0, 0])
    }
    if (bob && anchor) {
      links.length = 0
      links.push({ from: anchor.position, to: bob.position, tint: '#ffda80' })
    }
    if (bullet && plain) {
      links.length = 0
    }
  }
  reset()
  function step() {
    world.step()
    if (world.impacts.length) {
      const hit = world.impacts[0]!
      time = hit.fraction
      marker = hit
      stops += world.impacts.length
      peak = Math.max(peak, hit.impulse)
    }
    if (bullet && plain && world.tick === 1) {
      const start: V3 = [-2.55, 2.34, 0]
      const target: V3 = [bullet.position[0], 2.34, 0]
      links.push(
        { from: start, to: marker?.point ?? target, tint: cyan },
        { from: [-2.55, 0.87, 0], to: plain.position, tint: orange },
      )
    }
    self += world.constraints.selfContacts
    between += world.constraints.betweenContacts
    peak = Math.max(peak, world.constraints.softImpulse, joint?.impulse ?? 0)
    for (const e of world.jointBreaks) {
      broken++
      breakTick = e.tick
      links.length = 0
    }
  }
  function steps(n: number) {
    for (let k = 0; k < n; k++) {
      step()
    }
  }
  function trigger() {
    if (mode !== 3) {
      reset()
      steps([1, 42, 65][mode]!)
      return
    }
    if (joint!.broken) {
      reset()
    }
    const p = bob!.position
    const a = anchor!.position
    const dx = p[0] - a[0]
    const dy = p[1] - a[1]
    const dz = p[2] - a[2]
    const strength = 4.6 / (Math.hypot(dx, dy, dz) || 1)
    world.impulse(bob!, [dx * strength + 1.2, dy * strength, dz * strength])
    steps(12)
  }
  function light() {
    if (!bob) {
      return
    }
    if (joint?.broken) {
      reset()
    }
    world.impulse(bob, [1.6, 0, 0])
    steps(18)
  }
  function report() {
    let headline = ''
    let detail = ''
    let measure = 0
    if (bullet && plain) {
      measure = bullet.position[0]
      headline = time < 0 ? '尚未命中' : `首碰 ${(time * 100).toFixed(2)}% 步长`
      detail = `青 X ${measure.toFixed(2)} · 橙 X ${plain.position[0].toFixed(2)}`
    }
    else if (gel && !other) {
      measure = gel.positions[4]![0] - gel.positions[3]![0]
      headline = `自接触 ${self} 次`
      detail = `尖端有向间距 ${measure.toFixed(3)} m`
    }
    else if (gel && other) {
      measure = gel.velocities.reduce((v, p) => v + p[0], 0) / gel.positions.length
      headline = `组间接触 ${between} 次`
      detail = `青块平均速度 ${measure.toFixed(2)} m/s`
    }
    else if (bob && joint) {
      measure = bob.position[1]
      headline = joint.broken ? `第 ${breakTick} 步断裂` : '绳索连接中'
      detail = `断裂阈值 ${enabled ? '2.50 N·s' : '关闭'} · 高度 ${measure.toFixed(2)} m`
    }
    return {
      mode,
      enabled,
      tick: world.tick,
      stops,
      time,
      self,
      between,
      broken,
      breakTick,
      peak,
      measure,
      headline,
      detail,
      joints: world.constraints.joints,
      load: `${peak.toFixed(2)} N·s`,
    }
  }
  return {
    mode,
    world,
    colors,
    layers,
    links,
    get marker() {
      return marker
    },
    step,
    steps,
    reset,
    trigger,
    light,
    report,
    dispose: world.dispose,
  }
}
