import type { PolygonBody2D } from '@wevu/pixijs/physics-ext'
import { createExtendedWorld } from '@wevu/pixijs/physics-ext'

export type Chamber = 'polygon' | 'soft' | 'cloth' | 'water' | 'glass'
export const modes: readonly Chamber[] = ['polygon', 'soft', 'cloth', 'water', 'glass']
export const captions = ['棱石碰撞', '凝胶方块', '风帆试验', '潮汐水槽', '晶体破碎']
export const hints = [
  '点棱石附近给它一个反向冲量，观察反弹与旋转。',
  '点方块挤压附近顶点，观察形变与体积恢复。',
  '点布面吹风。金色铆钉固定，其他顶点自由摆动。',
  '点水面掀起波浪，水粒会反推橙色浮块。',
  '点晶体立即击碎，或让它自行落地撞碎。碎片约 4 秒后回收。',
]
type Point = [number, number, number]
export const columns = 11
const step = 1 / 120
const bounds = { min: [10, 9, -65], max: [350, 208, 65] } as const
function regular(x: number, y: number, r: number, sides: number, offset = 0): [number, number][] {
  return Array.from({ length: sides }, (_, i) => {
    const a = (i * Math.PI * 2) / sides + offset
    return [x + r * Math.cos(a), y + r * Math.sin(a)]
  })
}
function rect(x: number, y: number, w: number, h: number): [number, number][] {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ]
}
function jelly() {
  const positions: Point[] = []
  for (const z of [-25, 25]) {
    for (const y of [42, 116]) {
      for (const x of [143, 217]) {
        positions.push([x, y, z])
      }
    }
  }
  return {
    positions,
    tetrahedra: [
      [0, 1, 3, 7],
      [0, 3, 2, 7],
      [0, 2, 6, 7],
      [0, 6, 4, 7],
      [0, 4, 5, 7],
      [0, 5, 1, 7],
    ] as const,
  }
}
function sheet() {
  return Array.from({ length: columns * 7 }, (_, i): Point => [55 + (i % columns) * 25, 34 + Math.floor(i / columns) * 22, 0])
}
function drops() {
  return Array.from({ length: 112 }, (_, i): Point => [19 + (i % 14) * 8, 91 + Math.floor(i / 14) * 8, 0])
}
/** 演示使用与 SDK 一致的世界单位；Canvas 只是 XY 视图，Z 以斜投影展示。 */
export function createChamber(mode: Chamber) {
  const world = createExtendedWorld({ step, maxSteps: 8, iterations: 3, gravity: [0, 510, 0], fragmentLifetime: 4 })
  const walls = new Set<PolygonBody2D>()
  for (const points of [rect(-8, 210, 376, 28), rect(-8, -25, 16, 235), rect(352, -25, 16, 235), rect(0, -12, 360, 18)]) {
    walls.add(world.addPolygon({ vertices: points, mass: 0, friction: 0.25, restitution: 0.12 }))
  }
  let subject: PolygonBody2D | undefined
  let contacts = 0
  let particleContacts = 0
  let peak = 0
  let broken = 0
  let impact = 0
  if (mode === 'polygon') {
    subject = world.addPolygon({
      vertices: regular(80, 54, 26, 5, -0.24),
      velocity: [110, -20],
      angularVelocity: 1.7,
      restitution: 0.72,
      friction: 0.25,
    })
    world.addPolygon({
      vertices: regular(242, 82, 31, 6),
      velocity: [-90, 15],
      angularVelocity: -1.4,
      restitution: 0.66,
      friction: 0.16,
      mass: 1.2,
    })
    world.addPolygon({
      vertices: [
        [10, 109],
        [157, 144],
        [151, 160],
        [10, 126],
      ],
      mass: 0,
      restitution: 0.55,
      friction: 0.2,
    })
  }
  else if (mode === 'glass') {
    subject = world.addPolygon({
      vertices: regular(180, 76, 48, 8, Math.PI / 8),
      velocity: [0, 20],
      mass: 4,
      angularVelocity: 0.45,
      restitution: 0.36,
      friction: 0.22,
      breakImpulse: 95,
      separationSpeed: 152,
    })
  }
  else if (mode === 'water') {
    subject = world.addPolygon({ vertices: rect(152, 146, 26, 52), mass: 13, friction: 0.15, restitution: 0.25 })
    world.addPolygon({
      vertices: [
        [352, 140],
        [265, 201],
        [352, 207],
      ],
      mass: 0,
      restitution: 0.25,
    })
  }
  const soft
    = mode === 'soft'
      ? world.addSoftBody({
          ...jelly(),
          bounds,
          iterations: 4,
          stiffness: 0.032,
          volumeStiffness: 0.32,
          radius: 5,
          damping: 0.68,
          restitution: 0.6,
        })
      : undefined
  const cloth
    = mode === 'cloth'
      ? world.addCloth({
          positions: sheet(),
          columns,
          pinned: [0, 5, 10],
          bending: 0.05,
          stiffness: 0.87,
          damping: 1.35,
          gravity: [0, 370, 0],
          bounds,
          radius: 2,
        })
      : undefined
  const water
    = mode === 'water'
      ? world.addFluid({
          positions: drops(),
          bounds: { min: [10, 10, 0], max: [350, 208, 0] },
          smoothingRadius: 16,
          radius: 3.8,
          viscosity: 8,
          restDensity: 1.38,
          stiffness: 1570,
          restitution: 0.23,
          friction: 0.15,
          damping: 0.14,
        })
      : undefined
  const group = soft ?? cloth ?? water
  const startX = subject?.x ?? 0
  // 顶点按 x/y/z 位序排列。每条边只量一次，避免把刚体旋转误计为形变。
  function strain() {
    let max = 0
    if (soft) {
      for (let i = 0; i < 8; i++) {
        const a = soft.positions[i]!
        for (let bit = 1; bit <= 4; bit *= 2) {
          if (i & bit) {
            continue
          }
          const b = soft.positions[i | bit]!
          const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
          max = Math.max(max, Math.abs(length / (bit === 4 ? 50 : 74) - 1))
        }
      }
    }
    return max * 100
  }
  function observe() {
    contacts += world.stats.contacts
    particleContacts += world.stats.particleContacts
    peak = Math.max(peak, world.stats.peakImpulse)
    for (const hit of world.fractures) {
      broken += hit.fragments.length
      impact = hit.impulse
    }
  }
  function advance(dt: number) {
    world.advance(dt)
    observe()
  }
  function single() {
    world.step()
    observe()
  }
  function pulse(x = water ? 78 : 180, y = 110) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new RangeError('Invalid touch point')
    }
    if (mode === 'glass' && subject) {
      if (broken) {
        return '晶体已碎，重置后可再次击碎。'
      }
      world.shatter(subject, [x, y])
      observe()
      return '已从冲击点切分晶体。'
    }
    if (mode === 'polygon') {
      let closest = Infinity
      let chosen: PolygonBody2D | undefined
      for (const b of world.polygons()) {
        if (!b.mass) {
          continue
        }
        const d = Math.hypot(x - b.x, y - b.y)
        if (d < closest) {
          closest = d
          chosen = b
        }
      }
      if (chosen) {
        chosen.vx = chosen.x < x ? -155 : 155
        chosen.vy = -245
        chosen.angularVelocity = chosen.x < x ? -3 : 3
      }
      return '已弹起最近的棱石。'
    }
    if (!group) {
      throw new Error('Missing particles')
    }
    let cx = 0
    let cz = 0
    if (soft) {
      for (const [x, , z] of soft.positions) {
        cx += x
        cz += z
      }
      cx /= soft.positions.length
      cz /= soft.positions.length
    }
    for (let i = 0; i < group.positions.length; i++) {
      const p = group.positions[i]!
      const dx = p[0] - x
      const dy = p[1] - y
      const scale = 1 / (1 + (dx * dx + dy * dy) / (water ? 10000 : 5400))
      if (soft) {
        group.impulse([Math.sign(cx - p[0]) * 195 * scale, -225 * scale, Math.sign(cz - p[2]) * 230 * scale], i)
      }
      else if (cloth) {
        group.impulse([(x < 180 ? 1 : -1) * 320 * scale, -125 * scale, 480 * scale], i)
      }
      else {
        group.impulse([(x < 180 ? 245 : -245) * scale + dx * scale, -330 * scale, 0], i)
      }
    }
    return soft ? '已压缩软体。' : cloth ? '阵风已吹向帆面。' : '水槽已受到脉冲。'
  }
  function report() {
    let reading = ''
    let value = 0
    if (soft) {
      value = (soft.volume / soft.restVolume) * 100
      reading = `体积比 ${value.toFixed(2)}%`
    }
    else if (cloth) {
      value = cloth.positions.reduce((max, p) => Math.max(max, Math.abs(p[2])), 0)
      reading = `离面 ${value.toFixed(1)} px`
    }
    else if (water) {
      value = water.densities.reduce((a, b) => Math.max(a, b), 0)
      reading = `峰值密度 ${value.toFixed(2)}`
    }
    else if (mode === 'glass') {
      value = world.fragmentCount
      reading = `碎片 ${value} / ${broken}`
    }
    else {
      value = peak
      reading = `峰值冲量 ${peak.toFixed(1)}`
    }
    return {
      mode,
      tick: world.tick,
      contacts,
      particleContacts,
      peak,
      broken,
      impact,
      value,
      detail: soft ? `${strain().toFixed(2)}%` : water && subject ? `${(subject.x - startX).toFixed(2)} px` : '',
      reading,
      particles: group?.positions.length ?? 0,
      bodies: world.size - walls.size,
      blocks: world.stats.blocked,
    }
  }
  function reset() {
    world.reset()
    contacts = particleContacts = peak = broken = impact = 0
  }
  return { world, walls, mode, subject, soft, cloth, water, advance, single, pulse, report, reset, dispose: world.dispose }
}
export type ChamberWorld = ReturnType<typeof createChamber>
