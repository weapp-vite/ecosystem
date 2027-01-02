type V = readonly [number, number, number]

/** 只读相机、角色和碰撞体的世界坐标；移动平台与角色共用同一帧。 */
export interface TrailView {
  mode: number
  actor: { position: V, grounded: boolean, velocity: V }
  heading: number
  stride: number
  camera: { position: V, target: V, yaw: number, pitch: number }
  pieces: readonly {
    body: { vertices: readonly V[], indices: readonly number[] }
    kind: 'floor' | 'step' | 'ramp' | 'wall' | 'lift' | 'roof' | 'goal'
  }[]
}

type Piece = TrailView['pieces'][number]
type Project = (x: number, y: number, z: number) => V
const near = 0.15
const center = 117
const sides = [-1, 1]
const ink = '#102139'
const snow = '#fff7dd'
const mint = '#74ffdf'
const amber = '#ff9a32'
const trims = { floor: '#a4ebe3', step: '#ffcf68', ramp: '#69ffe3', wall: '#ff8761', lift: '#b8a1ff', roof: '#ffa654', goal: '#eaff82' }

function disc(ctx: CanvasRenderingContext2D, color: string, x: number, y: number, r: number) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, 2 * Math.PI)
  ctx.fillStyle = color
  ctx.fill()
}

function shape(ctx: CanvasRenderingContext2D, color: string, ...xy: number[]) {
  ctx.beginPath()
  ctx.moveTo(xy[0]!, xy[1]!)
  for (let i = 2; i < xy.length; i += 2) {
    ctx.lineTo(xy[i]!, xy[i + 1]!)
  }
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}

/** 远山按方位环绕，近崖再叠加机位平移产生的视差。 */
function valley(ctx: CanvasRenderingContext2D, horizon: number, camera: TrailView['camera']) {
  const { yaw, position } = camera
  const sky = ctx.createLinearGradient(0, horizon - 94, 0, horizon + 113)
  sky.addColorStop(0, '#3167a3')
  sky.addColorStop(0.31, '#83cce0')
  sky.addColorStop(0.47, '#ffe4b4')
  sky.addColorStop(0.72, '#a3c8ce')
  sky.addColorStop(1, '#638fa9')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, 360, 232)
  const turn = yaw / (2 * Math.PI)
  const sun = 180 + 1296 * (0.08 - turn - Math.round(0.08 - turn))
  disc(ctx, 'rgba(255,237,175,0.25)', sun, horizon - 29, 23)
  disc(ctx, '#fff6ce', sun, horizon - 29, 13)
  const parallax = position[0] * Math.cos(yaw) - position[2] * Math.sin(yaw)
  for (let layer = 0; layer < 2; layer++) {
    const shift = turn * 1296 + parallax * (layer ? 5 : 1)
    const step = layer ? 108 : 72
    const start = Math.floor(shift / step)
    for (let i = start - 1; i <= start + 5; i++) {
      const x = i * step - shift + (layer ? 23 : 7)
      const phase = (i * step * Math.PI) / 648
      const y = horizon + (layer ? 6 : -16) + 13 * Math.sin(phase * 5 + layer) - 8 * Math.cos(phase * 3)
      const base = horizon + (layer ? 100 : 52)
      shape(ctx, layer ? '#52839b' : '#94b0bd', x - step, base, x - step * 0.41, y + 16, x - 15, y + 13, x, y, x + 17, y + 9, x + step, base)
      shape(ctx, layer ? '#3e6885' : '#7897ac', x, y, x + 17, y + 9, x + step, base, x + 11, base, x + 18, y + 28, x + 5, y + 20)
      if (!layer) {
        shape(ctx, '#ffebcb', x - 15, y + 13, x, y, x + 17, y + 9, x + 6, y + 8, x + 4, y + 12, x - 2, y + 7)
      }
    }
  }
  const fog = ctx.createLinearGradient(0, horizon + 8, 0, horizon + 118)
  fog.addColorStop(0, 'rgba(188,238,230,0)')
  fog.addColorStop(0.75, 'rgba(188,238,230,0.84)')
  fog.addColorStop(1, 'rgba(135,196,206,0.55)')
  ctx.fillStyle = fog
  ctx.fillRect(0, horizon + 8, 360, 232)
  const drift = turn * 1440 + parallax * 10
  const start = Math.floor(drift / 144)
  for (let i = start - 1; i <= start + 3; i++) {
    const x = i * 144 - drift + 19
    const y = horizon + 54 + 22 * Math.sin(i * Math.PI * 0.6)
    shape(ctx, '#305772', x - 55, 260, x - 43, y + 2, x + 5, y, x + 25, y + 8, x + 49, 260)
    shape(ctx, '#254464', x + 5, y, x + 25, y + 8, x + 49, 260, x + 6, 260, x + 12, y + 28)
    shape(ctx, '#5caa9e', x - 43, y + 2, x - 14, y - 5, x + 5, y, x + 25, y + 8, x - 9, y + 7)
    shape(ctx, '#80c6ca', x - 26, y + 5, x - 20, y + 6, x - 18, 254, x - 34, 254)
    for (let j = 0; j < 5; j++) {
      const root = x - 38 + j * 9
      const h = 11 + 12 * Math.cos(i * Math.PI + j * 1.8) ** 2
      shape(ctx, '#234c5e', root - 5, y + 3, root - 2, y - h * 0.4, root - 4, y - h * 0.38, root, y - h, root + 5, y + 3)
    }
  }
}

/** 先在齐次坐标中与近面求交，绝不把镜头背后的点直接除以深度。 */
function face(ctx: CanvasRenderingContext2D, color: string, points: readonly V[], seal = false) {
  let a = points[points.length - 1]!
  let count = 0
  ctx.beginPath()
  for (const b of points) {
    if ((a[2] < near) !== (b[2] < near)) {
      const t = (near - a[2]) / (b[2] - a[2])
      const x = 180 + (a[0] + (b[0] - a[0]) * t) / near
      const y = center - (a[1] + (b[1] - a[1]) * t) / near
      if (count++) {
        ctx.lineTo(x, y)
      }
      else {
        ctx.moveTo(x, y)
      }
    }
    if (b[2] >= near) {
      const x = 180 + b[0] / b[2]
      const y = center - b[1] / b[2]
      if (count++) {
        ctx.lineTo(x, y)
      }
      else {
        ctx.moveTo(x, y)
      }
    }
    a = b
  }
  if (count < 3) {
    return
  }
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  if (seal) {
    ctx.lineWidth = 0.48
    ctx.strokeStyle = color
    ctx.stroke()
  }
}

interface Bounds {
  piece: Piece
  left: number
  right: number
  start: number
  end: number
  low: number
  high: number
}

function bounds(piece: Piece): Bounds {
  let left = Infinity
  let low = Infinity
  let start = Infinity
  let right = -Infinity
  let high = -Infinity
  let end = -Infinity
  for (const [x, y, z] of piece.body.vertices) {
    left = Math.min(left, x)
    right = Math.max(right, x)
    low = Math.min(low, y)
    high = Math.max(high, y)
    start = Math.min(start, z)
    end = Math.max(end, z)
  }
  return { piece, left, right, low, high, start, end }
}

/** 在真实三角形内取最高交点；台阶外和平台间的空隙没有落影。 */
function elevation({ vertices, indices }: Piece['body'], x: number, z: number) {
  let height = -Infinity
  for (let i = 0; i < indices.length; i += 3) {
    const a = vertices[indices[i]!]!
    const b = vertices[indices[i + 1]!]!
    const c = vertices[indices[i + 2]!]!
    const ux = b[0] - a[0]
    const uz = b[2] - a[2]
    const vx = c[0] - a[0]
    const vz = c[2] - a[2]
    const det = ux * vz - uz * vx
    if (Math.abs(det) < 1e-9) {
      continue
    }
    const u = ((x - a[0]) * vz - (z - a[2]) * vx) / det
    const v = ((z - a[2]) * ux - (x - a[0]) * uz) / det
    if (u >= -1e-6 && v >= -1e-6 && u + v <= 1.000001) {
      height = Math.max(height, a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]))
    }
  }
  return height
}

function platform(ctx: CanvasRenderingContext2D, project: Project, eye: V, box: Bounds) {
  const { piece, left, right, low, high, start, end } = box
  const { body, kind } = piece
  const { vertices, indices } = body
  const points = vertices.map(v => project(...v))
  if (points.every(p => p[2] < near)) {
    return
  }
  const trim = trims[kind]
  const middle = (left + right) / 2
  const top = kind === 'lift' ? '#7169a6' : kind === 'goal' ? '#42877b' : kind === 'ramp' ? '#43838c' : kind === 'step' ? '#59758c' : '#486884'
  let deck = false
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i]!
    const ib = indices[i + 1]!
    const ic = indices[i + 2]!
    const a = vertices[ia]!
    const b = vertices[ib]!
    const c = vertices[ic]!
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2]
    const vx = c[0] - a[0]
    const vy = c[1] - a[1]
    const vz = c[2] - a[2]
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    const side = nx * (eye[0] - a[0]) + ny * (eye[1] - a[1]) + nz * (eye[2] - a[2])
    const inside = nx * (middle - a[0]) + ny * ((low + high) / 2 - a[1]) + nz * ((start + end) / 2 - a[2])
    // 箱体剔除背面，单层坡道则保留两侧，不依赖三角形的绕序。
    if (kind !== 'ramp' && Math.abs(inside) > 1e-7 && side * inside >= 0) {
      continue
    }
    const up = ny * side > 0
    deck ||= up
    const color = up ? top : ny ? '#14263f' : nx ? '#284564' : '#20364e'
    face(ctx, color, [points[ia]!, points[ib]!, points[ic]!], true)
  }
  // 侧面的发光压条与承重暗槽固定在箱体上沿，升降时与顶面同步。
  if (high > low && kind !== 'ramp') {
    const band = Math.min(0.095, (high - low) * 0.32)
    function rim(x: number, z: number, u: number, w: number) {
      face(ctx, trim, [project(x, high, z), project(u, high, w), project(u, high - band, w), project(x, high - band, z)])
      for (const s of sides) {
        const t = 0.5 + s * 0.36
        const a = x + (u - x) * t
        const b = z + (w - z) * t
        const dx = (u - x) * 0.045
        const dz = (w - z) * 0.045
        face(ctx, ink, [project(a, high - band, b), project(a + dx, high - band, b + dz), project(a + dx, low, b + dz), project(a, low, b)])
      }
    }
    if (eye[2] < start || eye[2] > end) {
      const z = eye[2] < start ? start : end
      rim(left, z, right, z)
      if (kind === 'wall' || kind === 'roof' || kind === 'lift') {
        const span = Math.min((right - left) / 10, 0.23)
        const y = (low + high - band) / 2
        const h = Math.min(span, (high - low - band) * 0.32)
        for (let i = -2; i <= 2; i++) {
          const x = middle + (i - 0.5) * span
          face(ctx, trim, [project(x, y - h, z), project(x + span * 0.5, y - h, z), project(x + span, y + h, z), project(x + span * 0.5, y + h, z)])
        }
      }
    }
    if (eye[0] < left || eye[0] > right) {
      const x = eye[0] < left ? left : right
      rim(x, start, x, end)
    }
  }
  if (kind === 'goal') {
    const [x, y, depth] = project(middle, high + 1.15, (start + end) / 2)
    if (depth > near) {
      const u = 180 + x / depth
      const v = center - y / depth
      const r = Math.min(16, 91 / depth)
      shape(ctx, ink, u, v - r, u + r, v, u, v + r, u - r, v)
      shape(ctx, trim, u, v - r * 0.78, u + r * 0.78, v, u, v + r * 0.78, u - r * 0.78, v)
      disc(ctx, ink, u, v, r * 0.28)
    }
  }
  if (!deck) {
    return
  }
  function at(x: number, z: number) {
    const y = elevation(body, x, z)
    return Number.isFinite(y) ? project(x, y, z) : undefined
  }
  function stripe(color: string, x: number, u: number, z: number, w: number, slant = 0) {
    const a = at(x, z)
    const b = at(u, z + slant)
    const c = at(u, w + slant)
    const d = at(x, w)
    if (a && b && c && d) {
      face(ctx, color, [a, b, c, d])
    }
  }
  const width = right - left
  const length = end - start
  const inset = Math.min(width * 0.075, 0.22)
  const rows = Math.ceil(length / 1.7)
  for (let i = 0; i < rows; i++) {
    const z = start + (i * length) / rows
    const w = start + ((i + 1) * length) / rows
    for (const s of sides) {
      const x = s < 0 ? left : right
      stripe(ink, x, x - s * inset, z, w)
      stripe(i % 3 === 1 ? snow : trim, x - s * inset * 0.15, x - s * inset * 0.7, z, w - (w - z) * 0.1)
      if (width > 2.4) {
        stripe('#91b6c5', x - s * 0.44, x - s * 0.47, z, w)
      }
    }
    stripe('#2f4b68', left + inset, right - inset, z, Math.min(w, z + 0.035))
    if (kind === 'goal') {
      const cell = (width - inset * 2) / 12
      for (let j = 0; j < 12; j++) {
        const x = left + inset + j * cell
        stripe(j % 2 ? snow : ink, x, x + cell, z, Math.min(w, z + cell))
      }
    }
    else if (width > 1.2 && w - z > 0.48 && (i % 2 === 0 || kind === 'lift')) {
      const v = (w + z) / 2 - 0.17
      for (const s of sides) {
        stripe(kind === 'floor' ? '#85b4c5' : trim, middle + s * 0.38, middle, v, v + 0.12, 0.21)
      }
    }
  }
}

function shadow(ctx: CanvasRenderingContext2D, project: Project, boxes: Bounds[], [x, y, z]: V) {
  let floor: Bounds | undefined
  let ground = -Infinity
  for (const box of boxes) {
    if (x < box.left || x > box.right || z < box.start || z > box.end) {
      continue
    }
    const h = elevation(box.piece.body, x, z)
    if (h > ground && h <= y - 0.65) {
      floor = box
      ground = h
    }
  }
  if (!floor) {
    return
  }
  const gap = Math.max(0, y - ground - 0.9)
  const points: V[] = []
  ctx.globalAlpha = 0.54 / (1 + gap)
  for (let i = 0; i < 16; i++) {
    const t = i * Math.PI / 8
    const u = Math.max(floor.left, Math.min(floor.right, x + 0.43 * Math.cos(t)))
    const w = Math.max(floor.start, Math.min(floor.end, z + 0.34 * Math.sin(t)))
    const h = elevation(floor.piece.body, u, w)
    if (Number.isFinite(h)) {
      points.push(project(u, h, w))
    }
  }
  face(ctx, '#061634', points)
  ctx.globalAlpha = 1
}

/** 背包朝后、面罩朝前，左右肢体按相对航向分层。近墙收镜时限制角色放大率。 */
function explorer(ctx: CanvasRenderingContext2D, scene: TrailView, project: Project, focus: number) {
  const { actor, heading, stride, camera } = scene
  const [x, y, depth] = project(...actor.position)
  const unit = 1 / Math.max(1.62, depth)
  const angle = heading - camera.yaw
  const side = Math.sin(angle)
  const front = Math.cos(angle)
  const cp = Math.cos(camera.pitch)
  const sp = Math.sin(camera.pitch)
  const [vx, vy, vz] = actor.velocity
  const run = actor.grounded ? Math.min(1, Math.hypot(vx, vz) / 2) : 0
  const swing = actor.grounded ? Math.sin(stride) * run : 0.56
  const bob = 0.038 * run * Math.cos(2 * stride)
  const rise = actor.grounded ? 0 : Math.min(1, Math.max(0, 0.55 + vy * 0.12))
  ctx.save()
  ctx.translate(180 + x * unit, center - y * unit)
  ctx.scale(focus * unit, focus * unit)
  ctx.lineCap = 'round'
  function rod(color: string, width: number, x: number, y: number, u: number, v: number) {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(u, v)
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.stroke()
  }
  function limb(s: number, arm: boolean) {
    const a = arm ? 0.245 : 0.13
    const b = arm ? 0.36 + rise * 0.16 : 0.16
    const f = (arm ? -0.29 : 0.3) * swing * s
    const lift = actor.grounded ? run * Math.max(0, s * Math.cos(stride)) * 0.15 : 0.13 + 0.09 * s
    const x = front * s * a
    const y = ((arm ? -0.16 : 0.23) + bob) * cp + side * s * a * sp
    const down = arm ? 0.2 - rise * 0.51 : 0.79 - lift
    const forward = front * f - side * s * b
    const scale = 1 / (unit * Math.max(1.62, depth + forward * cp + down * sp))
    const u = (front * s * b + side * f) * scale
    const v = (down * cp - forward * sp) * scale + (camera.target[1] - actor.position[1]) * cp * (scale - 1)
    const mx = (x + u) / 2 + side * (arm ? -0.09 : 0.09)
    const my = (y + v) / 2
    rod(ink, 0.175, x, y, mx, my)
    rod(ink, 0.185, mx, my, u, v)
    rod('#7a9bb0', 0.078, x, y, mx, my)
    rod(arm ? amber : '#dde8e5', 0.126, mx, my, u, v)
    disc(ctx, ink, x, y, 0.122)
    disc(ctx, arm ? snow : '#8faabc', x, y - 0.022, 0.084)
    rod(ink, 0.215, u, v, u + 0.085 * side, v - 0.085 * front * sp)
    rod(arm ? '#a7c4cc' : amber, 0.092, u, v - 0.032, u + 0.08 * side, v - 0.032 - 0.08 * front * sp)
  }
  const close = side >= 0 ? 1 : -1
  limb(-close, false)
  limb(-close, true)
  limb(close, false)
  ctx.translate(0, bob * cp)
  rod(ink, 0.55, 0, -0.112, 0, 0.085)
  rod('#d85a21', 0.46, 0, -0.128, 0, 0.07)
  rod(amber, 0.42, 0, -0.14, 0, 0.015)
  const pack = -side * 0.217
  if (front > -0.4) {
    const w = 0.133 + 0.052 * front
    const dy = front * sp * 0.21
    rod(ink, w * 2.1, pack, dy - 0.1, pack, dy + 0.094)
    rod('#37617b', w * 1.65, pack, dy - 0.1, pack, dy + 0.065)
    rod(mint, 0.058, pack - w * 0.42, dy - 0.027, pack + w * 0.42, dy - 0.027)
    rod('#92bcc5', 0.031, pack - w * 0.4, dy + 0.066, pack + w * 0.4, dy + 0.066)
  }
  else {
    disc(ctx, ink, side * 0.13, 0, 0.108)
    disc(ctx, mint, side * 0.13, 0, 0.061)
  }
  ctx.translate(0, -bob * cp)
  limb(close, true)
  ctx.translate(0, (bob - 0.503) * cp)
  const aerial = 0.2 * front - 0.13 * side
  rod(ink, 0.045, aerial, -0.14, aerial + 0.044, -0.342)
  disc(ctx, ink, aerial + 0.044, -0.342, 0.065)
  disc(ctx, mint, aerial + 0.044, -0.342, 0.043)
  rod(ink, 0.574, -0.084, 0, 0.084, 0)
  rod('#a4c7d3', 0.49, -0.084, -0.002, 0.084, -0.002)
  rod(snow, 0.403, -0.094, -0.057, 0.094, -0.057)
  const visor = side * 0.212
  if (front < 0.42) {
    const w = 0.115 * Math.max(0, -front)
    rod(ink, 0.294, visor - w, 0.021, visor + w, 0.021)
    rod('#225575', 0.213, visor - w, 0.008, visor + w, 0.008)
    for (const s of sides) {
      rod(mint, 0.058, visor + s * w, -0.025, visor + s * w, 0.043)
    }
  }
  else {
    rod(amber, 0.125, -side * 0.14, -0.201, -side * 0.2, 0.13)
    rod(ink, 0.114, -side * 0.13 - 0.098, 0.075, -side * 0.13 + 0.098, 0.075)
    rod(mint, 0.037, -side * 0.13 - 0.054, 0.075, -side * 0.13 + 0.054, 0.075)
  }
  for (const s of sides) {
    if (side * s >= -0.16) {
      const x = front * s * 0.312
      disc(ctx, ink, x, 0.055, 0.102)
      disc(ctx, amber, x, 0.045, 0.074)
      disc(ctx, snow, x, 0.036, 0.031)
    }
  }
  ctx.restore()
}

/** 在 720 × 464 画布上绘制第三人称山谷试验场。 */
export function paintTrail(ctx: CanvasRenderingContext2D, scene: TrailView): void {
  const { camera } = scene
  const { position, target, yaw, pitch } = camera
  const [x, y, z] = position
  const dx = Math.sin(yaw)
  const dz = Math.cos(yaw)
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const distance = Math.hypot(target[0] - x, target[1] - y, target[2] - z)
  const focus = Math.min(207, Math.max(115, distance * 68))
  const project: Project = (u, v, w) => {
    const forward = (u - x) * dx + (w - z) * dz
    return [focus * ((u - x) * dz - (w - z) * dx), focus * ((v - y) * cp + forward * sp), forward * cp - (v - y) * sp]
  }
  ctx.save()
  ctx.scale(2, 2)
  valley(ctx, center - focus * sp / cp, camera)
  const boxes = scene.pieces.map(bounds)
  // 按整块地形的分离面决定遮挡，避免大底板的一半覆盖台阶。角色独立合成。
  boxes.sort((a, b) => {
    if (a.high <= b.low && b.high > a.low) {
      return y >= b.low ? -1 : 1
    }
    if (b.high <= a.low && a.high > b.low) {
      return y >= a.low ? 1 : -1
    }
    if (a.end <= b.start || b.end <= a.start) {
      return Math.abs(b.start + b.end - 2 * z) - Math.abs(a.start + a.end - 2 * z)
    }
    return Math.abs(b.left + b.right - 2 * x) - Math.abs(a.left + a.right - 2 * x)
  })
  for (const box of boxes) {
    platform(ctx, project, position, box)
  }
  shadow(ctx, project, boxes, scene.actor.position)
  explorer(ctx, scene, project, focus)
  ctx.restore()
}
