import type { Lab, V3 } from './lab'
import { shell } from './lab'

interface SceneView {
  world: Pick<Lab['world'], 'bodies'>
  colors: Lab['colors']
  gel?: Lab['gel']
  marker?: Lab['marker']
  layers?: readonly { points: readonly V3[], indices: readonly number[], tint: string }[]
  links?: readonly { from: V3, to: V3, tint: string }[]
}
interface Projected {
  x: number
  y: number
  depth: number
}
interface Face {
  a: Projected
  b: Projected
  c: Projected
  z: number
  tint: string
  light: number
  mesh: boolean
}
const tones = ['#74e9ed', '#f5aa57', '#a692ff', '#ee7996', '#62bafe', '#f2cb74', '#81e5b9', '#ffa899']
/** 可旋转观察的透视投影，只读物理世界的顶点和接触记录。 */
export function paintSpace(ctx: CanvasRenderingContext2D, lab: SceneView, yaw: number, pitch: number, wire: boolean) {
  const ca = Math.cos(yaw)
  const sa = Math.sin(yaw)
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  // 根据当前观察方向保留运动中的目标，不让飞离平台的碎片把主镜头拉走。
  let distance = 12
  function fit([x, y, z]: V3) {
    const u = x * ca + z * sa
    const v = z * ca - x * sa
    const w = y - 1.42
    distance = Math.max(distance, v * cp + w * sp + Math.max((480 * Math.abs(u)) / 165, (480 * Math.abs(w * cp - v * sp)) / 103))
  }
  for (const body of lab.world.bodies()) {
    if (body.kind === 'hull') {
      for (const p of body.vertices) {
        fit(p)
      }
    }
  }
  if (lab.gel) {
    for (const p of lab.gel.positions) {
      fit(p)
    }
  }
  if (lab.layers) {
    for (const layer of lab.layers) {
      for (const p of layer.points) {
        fit(p)
      }
    }
  }
  function project([x, y, z]: V3): Projected {
    const u = x * ca + z * sa
    const v = z * ca - x * sa
    const w = y - 1.42
    const depth = v * cp + w * sp
    const scale = 480 / Math.max(3, distance - depth)
    return { x: 180 + u * scale, y: 117 - (w * cp - v * sp) * scale, depth }
  }
  function line(a: Projected, b: Projected, tint: string, width: number) {
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.strokeStyle = tint
    ctx.lineWidth = width
    ctx.stroke()
  }
  function dot(p: Projected, r: number, color: string) {
    ctx.beginPath()
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
  }
  const queue: Face[] = []
  function faces(points: readonly V3[], indices: readonly number[], tint: string, mesh = false) {
    const projected = points.map(project)
    for (let i = 0; i < indices.length; i += 3) {
      const a = projected[indices[i]!]!
      const b = projected[indices[i + 1]!]!
      const c = projected[indices[i + 2]!]!
      const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)
      if (!mesh && area > 0) {
        continue
      }
      const p = points[indices[i]!]!
      const q = points[indices[i + 1]!]!
      const r = points[indices[i + 2]!]!
      const ax = q[0] - p[0]
      const ay = q[1] - p[1]
      const az = q[2] - p[2]
      const bx = r[0] - p[0]
      const by = r[1] - p[1]
      const bz = r[2] - p[2]
      const nx = ay * bz - az * by
      const ny = az * bx - ax * bz
      const nz = ax * by - ay * bx
      const light = (-0.52 * nx + 0.77 * ny + 0.37 * nz) / (Math.hypot(nx, ny, nz) || 1)
      queue.push({ a, b, c, z: (a.depth + b.depth + c.depth) / 3, tint, light, mesh })
    }
  }
  ctx.save()
  ctx.scale(2, 2)
  const g = ctx.createLinearGradient(0, 0, 330, 228)
  g.addColorStop(0, '#1e3157')
  g.addColorStop(0.62, '#10233e')
  g.addColorStop(1, '#1a2140')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 360, 232)
  for (let i = 0; i < 45; i++) {
    ctx.fillStyle = i % 3 ? '#36577d' : '#6084ae'
    ctx.fillRect(9 + ((i * 73) % 341), 10 + ((i * i * 29) % 118), i % 3 ? 1 : 1.6, 1.3)
  }
  for (let i = -4; i <= 4; i++) {
    line(project([i, -0.03, -3]), project([i, -0.03, 3]), i ? '#304769' : '#437897', 0.65)
    if (Math.abs(i) < 4) {
      line(project([-4, -0.03, i]), project([4, -0.03, i]), i ? '#304769' : '#437897', 0.65)
    }
  }
  let piece = 0
  for (const b of lab.world.bodies()) {
    if (b.kind !== 'mesh') {
      const center = project([b.position[0], 0, b.position[2]])
      ctx.save()
      ctx.translate(center.x, center.y)
      ctx.scale(1, 0.34)
      ctx.globalAlpha = 0.48
      dot({ x: 0, y: 0, depth: 0 }, b.kind === 'fragment' ? 10 : 28, '#091532')
      ctx.restore()
    }
    faces(b.vertices, b.indices, lab.colors.get(b) ?? tones[piece++ % tones.length]!, b.kind === 'mesh')
  }
  if (lab.gel) {
    faces(lab.gel.positions, shell, '#56debe')
  }
  if (lab.layers) {
    for (const layer of lab.layers) {
      faces(layer.points, layer.indices, layer.tint, true)
    }
  }
  queue.sort((a, b) => a.z - b.z)
  for (const { a, b, c, tint, light, mesh } of queue) {
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.lineTo(c.x, c.y)
    ctx.closePath()
    ctx.globalAlpha = mesh ? 0.48 : wire ? 0.42 : 1
    ctx.fillStyle = tint
    ctx.fill()
    ctx.globalAlpha = Math.abs(light - 0.25) * (mesh ? 0.16 : 0.42)
    ctx.fillStyle = light < 0.25 ? '#051332' : '#ffffff'
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.strokeStyle = wire ? '#eefff6' : mesh ? '#59b5d7' : '#def8ff'
    ctx.lineWidth = wire ? 1.15 : 0.5
    ctx.stroke()
  }
  if (lab.gel) {
    for (const v of lab.gel.positions) {
      dot(project(v), 2.2, '#defff6')
    }
    if (wire) {
      line(project(lab.gel.positions[0]!), project(lab.gel.positions[7]!), '#fff3ad', 1.4)
    }
  }
  if (lab.layers) {
    for (const layer of lab.layers) {
      for (const p of layer.points) {
        dot(project(p), wire ? 3 : 1.9, '#defdfb')
      }
    }
  }
  if (lab.links) {
    for (const link of lab.links) {
      const a = project(link.from)
      const b = project(link.to)
      line(a, b, link.tint, 1.8)
      dot(a, 3, link.tint)
      dot(b, 3, link.tint)
    }
  }
  const m = lab.marker
  if (wire && m) {
    const [x, y, z] = m.point
    const [u, v, w] = m.normal
    const a = project(m.point)
    const b = project([x + u, y + v, z + w])
    line(a, b, '#ffe282', 2)
    dot(a, 3, '#ff716a')
    dot(b, 2, '#ffe282')
  }
  const origin = project([0, 1.42, 0])
  const anchor = { x: 30, y: 199, depth: 0 }
  const dirs: V3[] = [
    [1, 1.42, 0],
    [0, 2.42, 0],
    [0, 1.42, 1],
  ]
  for (let j = 0; j < 3; j++) {
    const end = project(dirs[j]!)
    end.x = anchor.x + (end.x - origin.x) * 0.42
    end.y = anchor.y + (end.y - origin.y) * 0.42
    const tint = ['#ff967d', '#83f7c7', '#81cfff'][j]!
    line(anchor, end, tint, 1.6)
    ctx.font = 'bold 9px monospace'
    ctx.fillStyle = tint
    ctx.fillText('XYZ'[j]!, end.x - 2, end.y - 3)
  }
  ctx.restore()
}
