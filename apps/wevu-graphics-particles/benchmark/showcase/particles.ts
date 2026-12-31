import type { PolygonBody2D, PolygonSweep2D } from '@wevu/pixijs/studio/simulation'
import type { Showcase } from './contract'
import { createCloth3D, createFluid3D, createPolygonBody2D, createSoftBody3D, resolvePolygonContact2D, sweepConvex2D } from '@wevu/pixijs/studio/simulation'

type Point = [number, number, number]
const teal = '#7ee6cf'
const amber = '#ffcc80'
const ice = '#e4fff7'
const turn = Math.PI * 2
const columns = 17
const rows = 10
const scale = 32
const floor = -3.2
const base = 148 - scale * floor

interface Quarry {
  ledges: PolygonBody2D[]
  stone: PolygonBody2D
  impacts: number
  spark: PolygonSweep2D | null
  age: number
  step: (this: Quarry) => void
}

function createQuarry(): Quarry {
  const ledges = [
    createPolygonBody2D([[0, 257], [384, 257], [384, 288], [0, 288]], 0),
    createPolygonBody2D([[0, 0], [11, 0], [11, 257], [0, 257]], 0),
    createPolygonBody2D([[373, 0], [384, 0], [384, 257], [373, 257]], 0),
    createPolygonBody2D([[11, 99], [140, 146], [113, 162], [11, 131]], 0),
    createPolygonBody2D([[248, 201], [373, 155], [373, 187], [276, 218]], 0),
  ]
  const stone = createPolygonBody2D([[33, 34], [54, 17], [73, 23], [83, 46], [66, 64], [40, 56]])
  stone.vx = 115
  stone.vy = 35
  stone.angularVelocity = 3.3
  const delta: [number, number] = [0, 0]
  const dt = 1 / 120
  function step(this: Quarry) {
    stone.vy += 355 * dt
    stone.move(0, 0, stone.angularVelocity * dt)
    delta[0] = stone.vx * dt
    delta[1] = stone.vy * dt
    let hit: PolygonSweep2D | null = null
    let obstacle: PolygonBody2D | undefined
    for (const ledge of ledges) {
      const contact = sweepConvex2D(stone.vertices, ledge.vertices, delta)
      if (contact && (!hit || contact.fraction < hit.fraction)) {
        hit = contact
        obstacle = ledge
      }
    }
    this.age += dt
    if (hit && obstacle) {
      stone.move(delta[0] * hit.fraction, delta[1] * hit.fraction)
      const impulse = resolvePolygonContact2D(stone, obstacle, hit, 0.88, 0.22)
      if (impulse > 35) {
        this.impacts++
        this.spark = hit
        this.age = 0
      }
      const remaining = dt * (1 - hit.fraction)
      stone.move(stone.vx * remaining, stone.vy * remaining)
    }
    else {
      stone.move(delta[0], delta[1])
    }
  }
  return { ledges, stone, step, impacts: 0, spark: null, age: 0 }
}

export const particles: Showcase = {
  title: '粒子潮汐',
  kind: '2d',
  actions: ['风吹布料', '软体弹跳', '流体潮涌', '晶石碰撞'],
  create(canvas) {
    const ctx = (canvas as unknown as HTMLCanvasElement).getContext('2d')!
    const cloth = createCloth3D({
      positions: Array.from({ length: columns * rows }, (_, i): Point => {
        const u = i % columns
        const v = Math.floor(i / columns)
        return [-4.2 + u * 0.48, 2.85 - v * 0.44, Math.sin(u * 0.58) * 0.44]
      }),
      columns,
      pinned: Array.from({ length: rows }, (_, i) => i * columns),
      gravity: [5, -2.2, 0],
      damping: 1.5,
      iterations: 4,
    })

    // 两圈错开的五边形与南北极组成二十面体，体单元共享中心点。
    const vertices: Point[] = [[-2, 1.8, 0], [-2, 3.5, 0], [-2, 0.1, 0]]
    const cells: [number, number, number, number][] = []
    for (let i = 0; i < 10; i++) {
      const angle = turn * i / 10
      vertices.push([-2 + 1.52 * Math.cos(angle), 1.8 + (i % 2 ? -0.76 : 0.76), 1.52 * Math.sin(angle)])
      const end = (i + 2) % 10 + 3
      cells.push([0, i + 3, end, i % 2 + 1], [0, i + 3, end, (i + 1) % 10 + 3])
    }
    const body = createSoftBody3D({
      positions: vertices,
      tetrahedra: cells,
      bounds: { min: [-4.8, floor, -2], max: [4.8, 3.8, 2] },
      gravity: [0, -21, 0],
      stiffness: 0.026,
      volumeStiffness: 0.38,
      iterations: 3,
      restitution: 0.68,
    })
    const facets = cells.map(([, a, b, c], index) => ({ a, b, c, index, depth: 0 }))
    function byDepth(a: typeof facets[number], b: typeof facets[number]) {
      return a.depth - b.depth || a.index - b.index
    }
    const colors = ['#27899b', '#4cd1bf', '#1c627d', '#91ebd4', '#319caf', '#ffcc80', '#50bdb1']

    const fluid = createFluid3D({
      positions: Array.from({ length: 160 }, (_, i): Point => [
        -4.5 + (i % 8) * 0.46,
        -2.75 + (Math.floor(i / 8) % 10) * 0.51 + (i % 8) * 0.15,
        i < 80 ? -0.23 : 0.23,
      ]),
      bounds: { min: [-4.65, floor, -0.23], max: [4.65, 3.25, 0.23] },
      smoothingRadius: 0.85,
      restDensity: 1.65,
      stiffness: 1300,
      viscosity: 9,
      restitution: 0.2,
      gravity: [0, -19, 0],
    })
    const systems = [cloth, body, fluid]
    const x = new Float64Array(cloth.positions.length)
    const y = new Float64Array(x.length)
    const push: Point = [0, 0, 0]
    let frame = 0
    let mode = -1
    function simulate(target: number, action: number) {
      const system = systems[action]!
      if (action !== mode || target < frame) {
        mode = action
        frame = 0
        system.reset()
      }
      while (frame < target) {
        if (system === cloth) {
          push[0] = 0
          push[1] = 0.065 * Math.sin(frame * 0.08)
          push[2] = 0.29 * Math.cos(frame * 0.07)
          cloth.impulse(push)
        }
        else if (system === body && (frame === 0 || frame % 63 === 0)) {
          push[0] = frame === 0 ? 6 : -Math.sign(body.positions[0]![0]) * 5
          push[1] = frame === 0 ? 0 : 10
          push[2] = 0
          body.impulse(push)
        }
        else if (system === fluid && frame % 68 === 0) {
          push[0] = frame % 136 === 0 ? 9 : -9
          push[1] = 2
          push[2] = 0
          fluid.impulse(push)
        }
        system.advance(1 / 60)
        frame++
      }
      for (let i = 0; i < system.positions.length; i++) {
        const p = system.positions[i]!
        x[i] = 192 + p[0] * scale + p[2] * 11
        y[i] = 148 - p[1] * scale - p[2] * 9
      }
    }

    function disc(color: string, cx: number, cy: number, r: number) {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, turn)
      ctx.fill()
    }
    function sky() {
      ctx.fillStyle = '#10192f'
      ctx.fillRect(0, 0, 384, 288)
      for (let i = 0; i < 52; i++) {
        ctx.fillStyle = i % 7 ? '#345077' : ice
        ctx.fillRect((i * 97) % 384, 8 + (i * i * 7) % 161, 1.5, 1.5)
      }
      disc('#253555', 310, 58, 35)
      disc('#5d5265', 310, 58, 26)
      disc(amber, 310, 58, 21)
      ctx.fillStyle = '#213d60'
      ctx.beginPath()
      ctx.moveTo(0, 288)
      for (let i = 0; i <= 16; i++) {
        ctx.lineTo(24 * i, 193 + Math.sin(i * 1.35) * 18 - Math.cos(i * 2.2) * 9)
      }
      ctx.lineTo(384, 288)
      ctx.fill()
      ctx.fillStyle = '#162843'
      ctx.fillRect(0, 213, 384, 75)
      for (let i = 0; i < 36; i++) {
        ctx.fillStyle = i % 3 ? '#214462' : '#2a6176'
        ctx.fillRect(i * 71 % 378, 215 + i * 41 % 67, 5 + (i * 7 % 24), 1.5)
      }
    }
    function face(color: string, a: number, b: number, c: number, d?: number) {
      ctx.beginPath()
      ctx.moveTo(x[a]!, y[a]!)
      ctx.lineTo(x[b]!, y[b]!)
      ctx.lineTo(x[c]!, y[c]!)
      if (d !== undefined) {
        ctx.lineTo(x[d]!, y[d]!)
      }
      ctx.closePath()
      ctx.fillStyle = color
      ctx.fill()
      ctx.stroke()
    }
    function flag() {
      const pole = x[0]!
      ctx.fillStyle = '#284e66'
      ctx.fillRect(pole - 6, 35, 11, base - 35)
      ctx.fillStyle = amber
      ctx.fillRect(pole - 4, 35, 3, base - 35)
      disc(amber, pole, 35, 7)
      ctx.fillRect(pole - 21, base - 3, 42, 5)
      ctx.lineWidth = 0.8
      ctx.strokeStyle = '#134966'
      for (let v = 0; v < rows - 1; v++) {
        for (let u = 0; u < columns - 1; u++) {
          const i = v * columns + u
          const diamond = Math.abs(7.5 - u) + Math.abs(4 - v)
          const bright = cloth.positions[i + 1]![2] > cloth.positions[i]![2]
          const color = diamond < 1 ? ice : diamond < 3 ? amber : v === 0 || v === 8 ? teal : bright ? '#3ac2b4' : '#2687a0'
          face(color, i, i + 1, i + columns + 1, i + columns)
        }
      }
      for (let i = 0; i < cloth.positions.length; i += columns) {
        disc(ice, x[i]!, y[i]!, 2.6)
      }
      return `固定 ${rows} 点 · 旗尾深度 ${cloth.positions[columns - 1]![2].toFixed(2)}`
    }
    function jewel() {
      ctx.fillStyle = '#245670'
      ctx.fillRect(23, base, 338, 10)
      ctx.fillStyle = teal
      ctx.fillRect(23, base, 338, 2)
      const center = body.positions[0]!
      const shadow = 41 - center[1] * 7
      ctx.fillStyle = '#0e203d'
      ctx.fillRect(x[0]! - shadow, base + 3, 2 * shadow, 5)
      for (const facet of facets) {
        facet.depth = body.positions[facet.a]![2] + body.positions[facet.b]![2] + body.positions[facet.c]![2]
      }
      facets.sort(byDepth)
      ctx.strokeStyle = '#bcfff1'
      ctx.lineWidth = 1.2
      for (const facet of facets) {
        face(colors[facet.index % colors.length]!, facet.a, facet.b, facet.c)
      }
      for (let i = 1; i < body.positions.length; i++) {
        if (body.positions[i]![2] >= center[2]) {
          disc(ice, x[i]!, y[i]!, 3)
        }
      }
      return `体积 ${(body.volume / body.restVolume * 100).toFixed(1)}% · 高度 ${(center[1] - floor).toFixed(2)}`
    }
    function tide() {
      ctx.fillStyle = '#335a78'
      for (let i = 0; i < 10; i++) {
        ctx.fillRect(32, 48 + i * 22, 9, 2)
        ctx.fillRect(343, 48 + i * 22, 9, 2)
      }
      let peak = 0
      for (let i = 0; i < fluid.positions.length; i++) {
        const density = fluid.densities[i]!
        peak = Math.max(peak, density)
        const back = fluid.positions[i]![2] < 0
        disc(back ? '#286695' : '#2489ac', x[i]!, y[i]!, 8.2)
        disc(back ? '#50a6ba' : density < 1.45 ? ice : teal, x[i]! - 1, y[i]! - 1, 5.9)
        if (!back) {
          disc(ice, x[i]! - 2.6, y[i]! - 3, 1.6)
        }
      }
      ctx.strokeStyle = '#9dd3df'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(32, 30)
      ctx.lineTo(32, base + 11)
      ctx.lineTo(352, base + 11)
      ctx.lineTo(352, 30)
      ctx.stroke()
      return `${fluid.positions.length} 粒 · 峰值密度 ${peak.toFixed(2)}`
    }
    let quarry: Quarry | undefined
    function crystal(target: number) {
      if (!quarry || mode !== 3 || target < frame) {
        quarry = createQuarry()
        frame = 0
        mode = 3
      }
      while (frame < target) {
        quarry.step()
        frame++
      }
      const { stone, ledges, impacts, age, spark } = quarry
      ctx.lineWidth = 1
      ctx.strokeStyle = '#43738a'
      for (const ledge of ledges) {
        for (let i = 0; i < ledge.vertices.length; i++) {
          [x[i], y[i]] = ledge.vertices[i]!
        }
        face('#18435d', 0, 1, 2, 3)
        face('#276681', 0, 1, 2)
        ctx.beginPath()
        ctx.moveTo(x[0]!, y[0]!)
        ctx.lineTo(x[1]!, y[1]!)
        ctx.strokeStyle = teal
        ctx.lineWidth = 2.5
        ctx.stroke()
        ctx.lineWidth = 1
        ctx.strokeStyle = '#43738a'
      }
      const count = stone.vertices.length
      for (let i = 0; i < count; i++) {
        [x[i], y[i]] = stone.vertices[i]!
      }
      x[count] = stone.x
      y[count] = stone.y
      ctx.strokeStyle = ice
      for (let i = 0; i < count; i++) {
        face(colors[i]!, count, i, (i + 1) % count)
      }
      disc(ice, stone.x, stone.y, 4)
      disc(amber, x[0]!, y[0]!, 3)
      if (spark && age < 0.25) {
        const [nx, ny] = spark.normal
        const distance = 12 + age * 155
        for (let i = -2; i <= 2; i++) {
          disc(i % 2 ? ice : amber, spark.point[0] + distance * (nx - i * ny * 0.6), spark.point[1] + distance * (ny + i * nx * 0.6), 3 - age * 10)
        }
      }
      return `撞击 ${impacts} 次 · 角速度 ${stone.angularVelocity.toFixed(1)} rad/s`
    }
    return {
      render(time, action) {
        sky()
        if (action === 3) {
          return crystal(Math.floor(time * 120) % 600)
        }
        simulate(Math.floor(time * 60) % 300, action)
        return mode === 0 ? flag() : mode === 1 ? jewel() : tide()
      },
      dispose() {
        systems.length = 0
        quarry = undefined
        ctx.clearRect(0, 0, 384, 288)
      },
    }
  },
}
