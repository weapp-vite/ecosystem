import type { PolygonBody2D } from '@wevu/pixijs/physics-ext'
import type { ChamberWorld } from './lab'
import { columns } from './lab'

const gems = ['#60dcd2', '#ffb26e', '#a398fd', '#fb7887', '#7ebefb', '#f6d06b', '#78e4bf', '#fa92cd']
type XY = readonly [number, number]
type Vec = readonly [number, number, number]
function project(p: Vec): XY {
  return [p[0] + p[2] * 0.34, p[1] - p[2] * 0.22]
}

/** 以相同的 XY 世界坐标绘制碰撞面。软体与帆面额外投影深度分量。 */
export function paintLab(c: CanvasRenderingContext2D, l: ChamberWorld, wire: boolean) {
  function rect(x: number, y: number, w: number, h: number, color: string) {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  function line(a: XY, b: XY, color: string, width = 1) {
    c.beginPath()
    c.moveTo(...a)
    c.lineTo(...b)
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke()
  }
  function dot(x: number, y: number, r: number, color: string) {
    c.beginPath()
    c.arc(x, y, r, 0, Math.PI * 2)
    c.fillStyle = color
    c.fill()
  }
  function fill(points: readonly XY[], color: string, edge?: string) {
    c.beginPath()
    c.moveTo(...points[0]!)
    for (let i = 1; i < points.length; i++) {
      c.lineTo(...points[i]!)
    }
    c.closePath()
    c.fillStyle = color
    c.fill()
    if (edge) {
      c.lineWidth = 1
      c.strokeStyle = edge
      c.stroke()
    }
  }
  function mineral(b: PolygonBody2D, color: string) {
    const p = b.vertices
    fill(p, color)
    for (let i = 0; i < p.length; i++) {
      const a = p[i]!
      const q = p[(i + 1) % p.length]!
      const unit = Math.hypot(q[0] - a[0], q[1] - a[1]) || 1
      const shade = (q[0] - a[0] + q[1] - a[1]) / unit
      c.globalAlpha = 0.09 + Math.abs(shade) * 0.19
      fill([[b.x, b.y], a, q], shade < 0 ? '#062242' : '#ffffff')
      c.globalAlpha = 1
      line(a, q, '#e0fcff', wire ? 1.4 : 0.7)
      if (wire) {
        line([b.x, b.y], a, '#143456', 0.6)
      }
    }
    if (wire) {
      dot(b.x, b.y, 2, '#fff9b5')
      line([b.x, b.y], [b.x + b.vx * 0.12, b.y + b.vy * 0.12], '#fff9b5', 1.2)
    }
  }
  c.save()
  c.scale(2, 2)
  const g = c.createLinearGradient(0, 0, 360, 224)
  g.addColorStop(0, '#142a46')
  g.addColorStop(0.62, '#10233a')
  g.addColorStop(1, '#202745')
  c.fillStyle = g
  c.fillRect(0, 0, 360, 224)
  for (let i = 0; i < 13; i++) {
    for (let j = 0; j < 8; j++) {
      rect(17 + i * 27, 14 + j * 26, 1.5, 1.5, '#33506b')
    }
  }
  for (let i = 0; i < 8; i++) {
    rect(6, i * 25 + 20, i % 2 ? 4 : 8, 1, '#7196b1')
    rect(i % 2 ? 350 : 346, i * 25 + 20, i % 2 ? 4 : 8, 1, '#7196b1')
  }
  for (let j = 0; j < 2; j++) {
    const x = j ? 350 : 6
    rect(x, 6, 4, 206, '#33536d')
    rect(x, 6, 4, 30, '#77e3db')
    rect(x, 190, 4, 21, '#7caccb')
  }
  rect(6, 210, 348, 7, '#395874')
  rect(6, 210, 348, 2, '#9ac9da')
  rect(6, 6, 348, 1, '#44637d')
  for (let j = 0; j < 21; j++) {
    rect(j * 16 + 16, 214, 7, 1, '#83b2c0')
  }
  if (l.cloth) {
    const nodes = l.cloth.positions.map(project)
    line([32, 34], [328, 34], '#748dad', 3)
    rect(32, 31, 5, 7, '#ffd086')
    rect(323, 31, 5, 7, '#ffd086')
    for (let i = columns; i < nodes.length; i++) {
      const col = i % columns
      if (!col) {
        continue
      }
      const row = Math.floor(i / columns)
      const a = nodes[i - columns - 1]!
      const b = nodes[i - columns]!
      const e = nodes[i - 1]!
      const d = nodes[i]!
      const motif = (row === 3 || row === 4) && (col === 5 || col === 6)
      const base = motif ? '#ffdb88' : (col + row) % 2 ? '#46bcb3' : '#70e2c6'
      fill([a, b, d, e], base, wire ? '#2a5c6f' : base)
      const dz = l.cloth.positions[i]![2] - l.cloth.positions[i - 1]![2]
      if (Math.abs(dz) > 0.3) {
        c.globalAlpha = Math.min(0.4, Math.abs(dz) / 36)
        fill([a, b, d, e], dz > 0 ? '#ffffff' : '#011f44')
        c.globalAlpha = 1
      }
    }
    for (let i = 0; i < nodes.length; i++) {
      const [x, y] = nodes[i]!
      if (wire) {
        dot(x, y, 1.4, '#132a41')
      }
      if (i === 0 || i === 5 || i === 10) {
        dot(x, y, 5, '#714929')
        dot(x, y, 3.4, '#ffdd8c')
      }
    }
  }
  if (l.soft) {
    const nodes = l.soft.positions.map(project)
    const faces = [
      [0, 1, 3, 2],
      [0, 2, 6, 4],
      [1, 3, 7, 5],
      [2, 3, 7, 6],
      [0, 1, 5, 4],
      [4, 5, 7, 6],
    ]
    const shades = ['#634ec6', '#8a78f2', '#b7a6fc', '#6249a5', '#d1baff', '#9b80f7']
    const depth = (f: number[]) => f.reduce((sum, i) => sum + l.soft!.positions[i]![2], 0)
    for (const f of faces.slice().sort((a, b) => depth(a) - depth(b))) {
      const pts = f.map(i => nodes[i]!)
      c.globalAlpha = 0.84
      fill(pts, shades[faces.indexOf(f)]!, '#e0ccff')
      c.globalAlpha = 1
      if (wire) {
        line(pts[0]!, pts[2]!, '#f9daff', 0.7)
      }
    }
    for (const [x, y] of nodes) {
      dot(x, y, wire ? 3.5 : 2.3, '#f3e7ff')
    }
  }
  if (l.water) {
    const water = l.water
    for (let i = 0; i < water.positions.length; i++) {
      const [x, y] = water.positions[i]!
      const color = water.densities[i]! > 1.68 ? '#1582ce' : water.densities[i]! > 1.35 ? '#38c2eb' : '#88f2ff'
      dot(x, y, 4.2, color)
      if (wire) {
        line([x, y], [x + water.velocities[i]![0] * 0.044, y + water.velocities[i]![1] * 0.044], '#ffffff', 0.7)
      }
      else {
        rect(x - 1.8, y - 2.4, 1.6, 1.1, '#c0f5ff')
      }
    }
  }
  let n = 0
  for (const body of l.world.polygons()) {
    if (l.walls.has(body)) {
      continue
    }
    if (!body.mass) {
      fill(body.vertices, '#3d6483', '#9abfd9')
      line(body.vertices[0]!, body.vertices[1]!, '#ffcb85', 2)
      continue
    }
    mineral(
      body,
      l.world.isFragment(body) ? gems[n++ % gems.length]! : l.mode === 'glass' ? '#80d9ff' : l.water ? '#ffb359' : gems[n++ % 2]!,
    )
  }
  c.restore()
}
