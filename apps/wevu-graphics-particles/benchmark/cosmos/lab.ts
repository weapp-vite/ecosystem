import type { SpatialBody3D, SpatialSoftBody } from '@wevu/pixijs'
import { createExtendedWorld3D } from '@wevu/pixijs'

export type V3 = readonly [number, number, number]
export const scenes = ['凸包对撞', '旋转网格', '晶核破碎', '软体反推']
export const gestures = [
  '两颗晶体沿不同方向旋转，接触后会改变速度和自旋。',
  '旋转的折面托盘接住晶体。变形可抬高折面，不更换网格句柄。',
  '直接击碎，或让晶体落地。每个三角面生成一颗四面体碎片。',
  '软体从 Z 轴后方向前撞击金色晶体。切到俯视可观察反推。',
]
const blue = '#53d7ee'
const gold = '#ffb555'
const purple = '#ac92ff'
const floor = [-4, 0, -3, 4, 0, -3, 4, 0, 3, -4, 0, 3]
const facets = [0, 2, 1, 0, 3, 2]
export const shell = [0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5]
function octa(size: number): V3[] {
  return [
    [size, 0, 0],
    [-size, 0, 0],
    [0, 1.18 * size, 0],
    [0, -1.18 * size, 0],
    [0, 0, size],
    [0, 0, -size],
  ]
}
export function box(r: number, x = 0, y = 0, z = 0): V3[] {
  return Array.from({ length: 8 }, (_, i) => [x + (i & 1 ? r : -r), y + (i & 2 ? r : -r), z + (i & 4 ? r : -r)])
}
function trough(lift: number) {
  return [-3.5, lift, -2.5, 0, 0, -2.5, 3.5, lift, -2.5, -3.5, lift, 2.5, 0, 0, 2.5, 3.5, lift, 2.5]
}
export function createLab(index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= scenes.length) {
    throw new RangeError('Invalid lab')
  }
  const world = createExtendedWorld3D({
    gravity: [0, index === 1 || index === 2 ? -12 : 0, 0],
    iterations: 4,
    fragmentLifetime: 3,
    step: 1 / 120,
    maxSteps: 8,
  })
  const colors = new Map<SpatialBody3D, string>()
  let focus: SpatialBody3D, platform: SpatialBody3D | undefined, gel: SpatialSoftBody | undefined
  let folded = false
  if (index === 0) {
    focus = world.addHull({
      points: octa(0.98),
      position: [-2, 1.65, 0.42],
      rotation: [0.26, 0.37, -0.12],
      velocity: [2.65, 0, -0.35],
      angularVelocity: [0, 1.1, -0.55],
      mass: 1.6,
      restitution: 0.88,
    })
    const other = world.addHull({
      points: box(0.73, 0, 0, 0),
      position: [2, 1.63, -0.38],
      rotation: [0.05, 0.3, 0.2],
      velocity: [-2, 0, 0.5],
      angularVelocity: [0.65, -0.4, 0.38],
      restitution: 0.92,
      mass: 2,
    })
    colors.set(other, gold)
  }
  else if (index === 1) {
    platform = world.addMesh({
      positions: trough(0.62),
      indices: [0, 4, 1, 0, 3, 4, 1, 5, 2, 1, 4, 5],
      position: [0, 0.15, 0],
      angularVelocity: [0, 1.6, 0],
      restitution: 0.62,
      friction: 0.85,
    })
    focus = world.addHull({
      points: box(0.56, 0, 0, 0),
      position: [1.42, 3.46, 0.5],
      rotation: [0.22, 0.26, 0.42],
      angularVelocity: [1, 0.25, 0.35],
      restitution: 0.7,
      friction: 0.8,
    })
  }
  else if (index === 2) {
    platform = world.addMesh({ positions: floor, indices: facets, restitution: 0.47, friction: 0.24 })
    focus = world.addHull({
      points: octa(1.1),
      position: [0, 3.18, 0],
      rotation: [0.22, 0.13, 0.18],
      angularVelocity: [0.46, 0.91, 0.37],
      breakImpulse: 2.5,
      separationSpeed: 3.25,
      mass: 3.5,
      restitution: 0.55,
    })
  }
  else {
    focus = world.addHull({
      points: octa(0.58),
      position: [0.25, 1.53, 0.91],
      rotation: [0.12, 0.3, 0.13],
      mass: 3,
      restitution: 0.6,
      friction: 0.12,
    })
    gel = world.addSoftBody({
      positions: box(0.78, 0, 1.55, -1.68),
      tetrahedra: [
        [0, 1, 3, 7],
        [0, 3, 2, 7],
        [0, 2, 6, 7],
        [0, 6, 4, 7],
        [0, 4, 5, 7],
        [0, 5, 1, 7],
      ],
      radius: 0.11,
      stiffness: 0.09,
      iterations: 4,
      volumeStiffness: 0.35,
      restitution: 0.48,
      damping: 0.08,
    })
  }
  colors.set(focus, index === 2 ? purple : index === 3 ? gold : blue)
  if (platform) {
    colors.set(platform, '#438ab0')
  }
  let hits = 0
  let meshHits = 0
  let softHits = 0
  let cells = 0
  let created = 0
  let peak = 0
  let last: { point: V3, normal: V3, triangle?: number } | undefined
  function restart() {
    world.reset()
    gel?.impulse([0, 0, 2.6])
    folded = false
    last = undefined
    hits = meshHits = softHits = cells = created = peak = 0
  }
  restart()
  function advance(seconds: number) {
    world.advance(seconds)
    hits += world.stats.contacts
    meshHits += world.stats.meshContacts
    softHits += world.stats.softContacts
    cells += world.stats.cellContacts
    if (world.strongest && (!last || world.stats.peakImpulse > peak)) {
      const hit = world.strongest
      last = { point: hit.point, normal: hit.normal, triangle: hit.triangle }
      peak = hit.impulse
    }
    for (const burst of world.fractures) {
      created += burst.fragments.length
    }
  }
  function steps(n: number) {
    for (let i = 0; i < n; i++) {
      advance(1 / 120)
    }
  }
  function pulse(x = 0, y = 0) {
    if (gel) {
      gel.impulse([x, 0.3 * y, 2])
      return '已向软体施加纵深冲量。'
    }
    if (index === 2) {
      if (created) {
        return '请重置晶核后再次击碎。'
      }
      const [a, b, c] = focus.position
      created = world.shatter(focus, [a + x, b + y, c + 0.34]).length
      return `已切分成 ${created} 个四面体。`
    }
    if (platform) {
      folded = !folded
      world.updateMesh(platform, trough(folded ? 1.46 : 0.62))
      return folded ? '已抬高两侧折面。' : '已放低两侧折面。'
    }
    const [a, b, c] = focus.position
    world.impulse(focus, [2.75, 0, -0.3], [a, b + 0.42 + y * 0.3, c + 0.42 + x * 0.25])
    return '已施加偏心冲量。'
  }
  function report() {
    const secondary = gel
      ? `体积比 ${((100 * gel.volume) / gel.restVolume).toFixed(2)}%`
      : index === 2
        ? `存活 ${world.fragmentCount} / ${created} 片`
        : platform
          ? `接触三角面 ${last?.triangle ?? '—'}`
          : `绕 Y 自旋 ${focus.angularVelocity[1].toFixed(2)} rad/s`
    return {
      tick: world.tick,
      hits,
      meshHits,
      softHits,
      cells,
      created,
      peak,
      folded,
      secondary,
      fragments: world.fragmentCount,
      volume: gel?.volume ?? 0,
      bodyCount: world.size,
      z: focus.position[2],
      vz: focus.velocity[2],
      omega: focus.angularVelocity[1],
      triangle: last?.triangle ?? -1,
      primary: `${peak.toFixed(2)} N·s`,
      tracking: created ? '母体已破碎' : `Z ${focus.position[2].toFixed(2)} · Vz ${focus.velocity[2].toFixed(2)}`,
    }
  }
  return {
    index,
    world,
    focus,
    platform,
    gel,
    colors,
    restart,
    advance,
    steps,
    pulse,
    report,
    get marker() {
      return last
    },
    dispose: world.dispose,
  }
}
export type Lab = ReturnType<typeof createLab>
