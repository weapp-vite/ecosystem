type V = readonly [number, number, number]

/** 只读取物理步给出的世界坐标、车身基向量和按米采样的路面。 */
export interface RoverView {
  mode: number
  vehicle: {
    chassis: { position: V, axes: readonly V[] }
    wheels: readonly {
      center: V
      mount: V
      radius: number
      steering: number
      spin: number
      grounded: boolean
      compression: number
    }[]
  }
  road: readonly { z: number, left: number, right: number }[]
}

interface Point {
  x: number
  y: number
  depth: number
}
type Project = (x: number, y: number, z: number) => Point
type Road = RoverView['road']
type Wheel = RoverView['vehicle']['wheels'][number]

const sides = [-1, 1]
const ink = '#081428'
const alloy = '#b9d7e7'
const paint = '#ff8c38'
const sunlit = '#ffcc63'
const stripe = '#fff5d6'

function quad(ctx: CanvasRenderingContext2D, color: string, a: Point, b: Point, c: Point, d: Point) {
  if ((a.x < 0 && b.x < 0 && c.x < 0 && d.x < 0) || (a.x > 360 && b.x > 360 && c.x > 360 && d.x > 360)
    || (a.y > 232 && b.y > 232 && c.y > 232 && d.y > 232) || (a.y < 0 && b.y < 0 && c.y < 0 && d.y < 0)
    || Math.max(a.depth, b.depth, c.depth, d.depth) < 0.2) {
    return false
  }
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(b.x, b.y)
  ctx.lineTo(c.x, c.y)
  ctx.lineTo(d.x, d.y)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  return true
}

function line(ctx: CanvasRenderingContext2D, color: string, width: number, a: Point, b: Point) {
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(b.x, b.y)
  ctx.lineWidth = width
  ctx.strokeStyle = color
  ctx.stroke()
}

function sky(ctx: CanvasRenderingContext2D, horizon: number, yaw: number) {
  const dusk = ctx.createLinearGradient(0, 0, 0, horizon)
  dusk.addColorStop(0, '#132349')
  dusk.addColorStop(0.66, '#386295')
  dusk.addColorStop(1, '#efad94')
  ctx.fillStyle = dusk
  ctx.fillRect(0, 0, 360, 232)
  const moon = 86 + 32 * Math.sin(yaw)
  ctx.beginPath()
  ctx.arc(moon, horizon - 21, 11, 0, 2 * Math.PI)
  ctx.fillStyle = '#ffe1b6'
  ctx.fill()
  for (let layer = 0; layer < 2; layer++) {
    ctx.beginPath()
    ctx.moveTo(0, 232)
    for (let i = -2; i <= 22; i++) {
      const x = i * 18 - Math.sin(yaw) * (layer ? 30 : 16)
      const y = horizon + layer * 11 - 11 - 8 * Math.cos(i * 1.38 + layer) - 6 * Math.sin(i * 3.6 + layer)
      ctx.lineTo(x, y)
    }
    ctx.lineTo(360, 232)
    ctx.fillStyle = layer ? '#1e3251' : '#425986'
    ctx.fill()
  }
}

function elevation(row: Road[number], x: number) {
  return row.left + (row.right - row.left) * ((x + 6) / 12)
}

/** 每米只画一段，车道线及肩部色块与该段共用左右高程。 */
function track(ctx: CanvasRenderingContext2D, scene: RoverView, project: Project, index: number, forward: number) {
  const { road, mode } = scene
  const ice = mode === 2
  const accent = mode === 1 || mode === 3 ? '#ffc368' : '#79ecde'
  const surface = ice ? '#477999' : mode === 1 ? '#48465b' : '#354663'
  const shade = ice ? '#427493' : mode === 1 ? '#423f56' : '#32415d'
  const reach = Math.ceil(40 * Math.abs(forward)) + 8
  const first = Math.max(0, index - (forward < 0 ? reach : 9))
  const last = Math.min(road.length - 2, index + (forward < 0 ? 9 : reach))
  for (let j = first; j <= last; j++) {
    const i = forward < 0 ? j : last - (j - first)
    const a = road[i]!
    const b = road[i + 1]!
    function at(x: number, t: number) {
      const h = elevation(a, x)
      return project(x, h + (elevation(b, x) - h) * t, a.z + t)
    }
    function band(x: number, end: number, color: string) {
      quad(ctx, color, at(x, 0), at(end, 0), at(end, 1), at(x, 1))
    }
    if (!quad(ctx, i % 4 < 2 ? surface : shade, at(-6, 0), at(6, 0), at(6, 1), at(-6, 1))) {
      continue
    }
    const close = Math.abs(index - i) < 22
    for (const s of sides) {
      band(s * 5.62, s * 6, i % 2 ? '#243852' : accent)
      if (close) {
        band(s * 5.51, s * 5.57, '#c5e4f1')
        band(s * 1.98, s * 2.03, ice ? '#a0d7ed' : '#667995')
        if (mode === 1 && a.left !== a.right) {
          const edge = a.left > a.right ? -1 : 1
          if (s === edge) {
            quad(ctx, '#988165', at(s * 0.35, 0), at(s * 1.9, 0), at(s * 1.9, 0.09), at(s * 0.35, 0.09))
          }
        }
      }
      if (i % 4 === 0) {
        band(s * 2.12, s * 2.43, accent)
        const x = s * 5.83
        const base = at(x, 0)
        if (base.depth > 0.5 && base.x > -5 && base.x < 365) {
          const h = elevation(a, x)
          const top = project(x, h + 0.84, a.z)
          const width = Math.min(7, 30 / base.depth)
          line(ctx, ink, width, base, top)
          line(ctx, accent, width, project(x, h + 0.57, a.z), top)
        }
      }
      if (i % 6 === 0 || (mode === 3 && b.left > a.left)) {
        quad(ctx, accent, at(s * 0.57, 0.08), at(0, 0.55), at(0, 0.82), at(s * 0.57, 0.35))
      }
      if (ice && i % 3 === 0) {
        quad(ctx, '#6499b6', at(s * 0.8, 0), at(s * 1.2, 0), at(s * 1.86, 0.96), at(s * 1.75, 0.96))
      }
    }
    if (i % 6 === 3) {
      band(-0.055, 0.055, '#b1c8d9')
    }
  }
}

/** 将轮辋和胎面都绕转向后的轮轴旋转，不以车身位移代替轮速。 */
function tire(ctx: CanvasRenderingContext2D, project: Project, axes: readonly V[], wheel: Wheel) {
  const { center, radius, steering, spin, grounded } = wheel
  const x = axes[0]!
  const y = axes[1]!
  const z = axes[2]!
  const cs = Math.cos(steering)
  const sn = Math.sin(steering)
  function rim(offset: number, up: number, along: number) {
    const u = offset * cs + along * sn
    const v = along * cs - offset * sn
    return project(
      center[0] + x[0] * u + y[0] * up + z[0] * v,
      center[1] + x[1] * u + y[1] * up + z[1] * v,
      center[2] + x[2] * u + y[2] * up + z[2] * v,
    )
  }
  const centerPoint = project(...center)
  const top = rim(0, radius, 0)
  const front = rim(0, 0, radius)
  const edge = (top.x - centerPoint.x) * (front.y - centerPoint.y) > (top.y - centerPoint.y) * (front.x - centerPoint.x) ? 0.15 : -0.15
  const hub = rim(edge, 0, 0)
  const near: Point[] = []
  const far: Point[] = []
  const steps = 16
  for (let i = 0; i < steps; i++) {
    const angle = spin + i * 2 * Math.PI / steps
    const up = radius * Math.cos(angle)
    const along = radius * Math.sin(angle)
    near.push(rim(edge, up, along))
    far.push(rim(-edge, up, along))
  }
  function disc(scale: number, color: string) {
    ctx.beginPath()
    ctx.moveTo(hub.x + (near[0]!.x - hub.x) * scale, hub.y + (near[0]!.y - hub.y) * scale)
    for (let i = 1; i < steps; i++) {
      const p = near[i]!
      ctx.lineTo(hub.x + (p.x - hub.x) * scale, hub.y + (p.y - hub.y) * scale)
    }
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
  }
  // 两片侧壁间只绘制朝向镜头的胎块，保留轮胎在正后方的厚度。
  for (let i = 0; i < steps; i++) {
    const j = (i + 1) % steps
    const a = near[i]!
    const b = near[j]!
    const c = far[i]!
    if (((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * edge > 0) {
      continue
    }
    quad(ctx, i % 2 ? '#1c2b40' : '#0a1324', a, b, far[j]!, c)
  }
  disc(1, '#070e1d')
  disc(0.72, '#394f68')
  disc(0.61, grounded ? alloy : sunlit)
  disc(0.51, ink)
  for (let i = 0; i < steps; i += 4) {
    const p = near[i]!
    line(ctx, i ? '#7198ae' : paint, 2.3, hub, { x: (p.x + hub.x) / 2, y: (p.y + hub.y) / 2, depth: hub.depth })
  }
  disc(0.19, grounded ? '#8afae5' : sunlit)
}

/** 车体采用局部米制坐标；按观察点所在半空间选择可见侧板和端面。 */
function shell(ctx: CanvasRenderingContext2D, p: Project, eye: V) {
  const s = eye[0] > 0 ? 1 : -1
  const end = eye[2] > 0 ? 1 : -1
  const flank = s * 0.82
  const tail = end * 1.7
  const roof = 0.78
  function deck(color: string, y: number, w: number, back: number, front: number) {
    quad(ctx, color, p(-w, y, back), p(w, y, back), p(w, y, front), p(-w, y, front))
  }
  function cabin() {
    const bottom = end > 0 ? 1.02 : -1.07
    const top = end > 0 ? 0.27 : -0.54
    quad(ctx, '#12405f', p(-0.63, 0.22, bottom), p(0.63, 0.22, bottom), p(0.5, roof, top), p(-0.5, roof, top))
    quad(ctx, '#3883a3', p(-0.49, roof, top), p(0.47, roof, top), p(0.55, 0.53, top + (bottom - top) * 0.45), p(-0.24, 0.53, top + (bottom - top) * 0.45))
    for (const k of sides) {
      line(ctx, paint, 3, p(k * 0.63, 0.22, bottom), p(k * 0.5, roof, top))
    }
    quad(ctx, ink, p(s * 0.63, 0.22, -1.07), p(s * 0.63, 0.22, 1.02), p(s * 0.5, roof, 0.27), p(s * 0.5, roof, -0.54))
    quad(ctx, '#2c6d90', p(s * 0.61, 0.32, -0.87), p(s * 0.61, 0.32, 0.82), p(s * 0.52, 0.7, 0.25), p(s * 0.52, 0.7, -0.48))
    line(ctx, ink, 3, p(s * 0.61, 0.28, -0.35), p(s * 0.51, 0.74, -0.25))
    if (eye[1] > roof) {
      deck(sunlit, roof, 0.53, -0.58, 0.31)
      deck(ink, roof, 0.2, -0.58, 0.31)
      deck(stripe, roof, 0.11, -0.58, 0.31)
    }
  }
  if (eye[1] < 0.22) {
    cabin()
  }
  if (Math.abs(eye[0]) > 0.82) {
    function panel(color: string, low: number, high: number, back: number, front: number, rake = 0) {
      quad(ctx, color, p(flank, low, back), p(flank, low, front), p(flank, high, front + rake), p(flank, high, back + rake))
    }
    panel('#b94922', -0.22, 0.22, -1.7, 1.7)
    panel(paint, -0.11, 0.22, -1.7, 1.7)
    panel(ink, -0.22, -0.13, -1.7, 1.7)
    panel(ink, -0.12, 0.22, -0.65, -0.2, 0.36)
    panel(stripe, -0.12, 0.22, -0.12, 0.05, 0.36)
    panel(sunlit, 0.16, 0.22, -1.7, 1.7)
  }
  if (Math.abs(eye[2]) > 1.7) {
    function bumper(color: string, w: number, low: number, high: number) {
      quad(ctx, color, p(-w, low, tail), p(w, low, tail), p(w, high, tail), p(-w, high, tail))
    }
    bumper('#ce5122', 0.82, -0.22, 0.22)
    bumper(ink, 0.82, -0.18, 0.14)
    bumper('#45617d', 0.52, -0.22, -0.09)
    bumper(alloy, 0.39, -0.16, -0.13)
    for (const k of sides) {
      const a = p(k * 0.32, 0.06, tail)
      const b = p(k * 0.75, 0.06, tail)
      line(ctx, end > 0 ? '#73e8ff' : '#ff3954', 5, a, b)
      line(ctx, end > 0 ? '#ffffff' : '#ffb1a0', 1.6, a, b)
    }
  }
  if (eye[1] < -0.22) {
    deck(ink, -0.22, 0.82, -1.7, 1.7)
    deck('#344861', -0.22, 0.34, -1.36, 1.36)
  }
  if (eye[1] >= 0.22) {
    deck(paint, 0.22, 0.82, -1.7, 1.7)
    deck(sunlit, 0.22, 0.69, -1.7, 1.7)
    deck(ink, 0.22, 0.2, -1.7, 1.7)
    deck(stripe, 0.22, 0.11, -1.7, 1.7)
    for (const k of sides) {
      for (let i = 0; i < 3; i++) {
        const z = -1.51 + i * 0.13
        line(ctx, '#653727', 1.8, p(k * 0.32, 0.22, z), p(k * 0.58, 0.22, z))
      }
    }
    cabin()
    if (eye[2] < -0.54 || Math.abs(eye[0]) > 2) {
      for (const k of sides) {
        line(ctx, ink, 3, p(k * 0.54, 0.22, -1.52), p(k * 0.54, 0.42, -1.52))
      }
      deck(ink, 0.42, 0.85, -1.68, -1.43)
      line(ctx, '#5391a7', 1.4, p(-0.82, 0.42, -1.68), p(0.82, 0.42, -1.68))
    }
  }
}

/** 后上方追车或侧视近景；镜头跟随水平航向，地平线不随车身翻滚。 */
export function paintRover(ctx: CanvasRenderingContext2D, scene: RoverView, side: boolean): void {
  const { chassis, wheels } = scene.vehicle
  const { position, axes } = chassis
  const [cx, cy, cz] = position
  const right = axes[0]!
  const up = axes[1]!
  const front = axes[2]!
  const yaw = Math.atan2(front[0], front[2]) - (side ? 1.4 : 0.44)
  const pitch = side ? 0.16 : 0.34
  const dx = Math.sin(yaw)
  const dz = Math.cos(yaw)
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const focus = side ? 385 : 218
  const { road } = scene
  const start = road[0]?.z ?? 0
  const index = Math.floor(cz - start)
  function ground(x: number, z: number) {
    const i = Math.floor(z - start)
    const a = road[i]
    const b = road[i + 1]
    if (!a || !b) {
      return a ? elevation(a, x) : 0
    }
    const h = elevation(a, x)
    return h + (elevation(b, x) - h) * (z - a.z)
  }
  const onRoad = Math.abs(cx) < 6 && index >= 0 && index < road.length - 1
  const height = onRoad ? cy - ground(cx, cz) : 0
  const vertical = Math.abs(front[1])
  const distance = (side ? 5.9 : 4.7) + vertical * 1.7 + Math.max(0, height - 1.5) * (side ? 2.2 : 1.4)
  const anchor = (side ? 128 : 132) - Math.max(0, Math.min(37, (height - 0.8) * 28)) * (1 - vertical)
  function project(x: number, y: number, z: number): Point {
    const forward = (x - cx) * dx + (z - cz) * dz
    const depth = distance + forward * cp - (y - cy) * sp
    const scale = focus / Math.max(0.2, depth)
    return { x: 172 + ((x - cx) * dz - (z - cz) * dx) * scale, y: anchor - ((y - cy) * cp + forward * sp) * scale, depth }
  }
  function local(x: number, y: number, z: number) {
    return project(cx + right[0] * x + up[0] * y + front[0] * z, cy + right[1] * x + up[1] * y + front[1] * z, cz + right[2] * x + up[2] * y + front[2] * z)
  }
  function eye(axis: V) {
    return distance * (sp * axis[1] - cp * (dx * axis[0] + dz * axis[2]))
  }
  const camera: V = [eye(right), eye(up), eye(front)]
  ctx.save()
  ctx.scale(2, 2)
  sky(ctx, anchor - focus * sp / cp, yaw)
  track(ctx, scene, project, index, dz)
  if (onRoad) {
    function shadow(x: number, z: number) {
      const u = Math.max(-6, Math.min(6, cx + x * right[0] + z * front[0]))
      const v = Math.max(start, Math.min(road[road.length - 1]!.z, cz + x * right[2] + z * front[2]))
      return project(u, ground(u, v), v)
    }
    ctx.globalAlpha = 0.52 / Math.max(1, height)
    quad(ctx, '#040a19', shadow(-1, -1.55), shadow(1, -1.55), shadow(1, 1.55), shadow(-1, 1.55))
    ctx.globalAlpha = 1
  }
  // 先画远侧轮组，再让车身遮挡它；近侧的支架和轮胎保留完整轮廓。
  for (const layer of sides) {
    if (layer > 0) {
      shell(ctx, local, camera)
    }
    for (let i = 0; i < wheels.length; i++) {
      const s = i % 2 ? 1 : -1
      if ((camera[0] >= 0 ? s : -s) !== layer) {
        continue
      }
      const wheel = wheels[i]!
      const mount = project(...wheel.mount)
      const hub = project(...wheel.center)
      const arm = local(s * 0.82, 0.2, i < 2 ? 0.64 : -0.64)
      line(ctx, ink, 6, arm, mount)
      line(ctx, alloy, 2, arm, mount)
      line(ctx, ink, 7, mount, hub)
      line(ctx, alloy, 3, mount, hub)
      line(ctx, ink, 6, arm, hub)
      const travel = 0.54 - Math.min(0.25, Math.max(0, wheel.compression))
      const piston = { x: arm.x + (hub.x - arm.x) * travel, y: arm.y + (hub.y - arm.y) * travel, depth: arm.depth }
      line(ctx, alloy, 2, piston, hub)
      line(ctx, wheel.grounded ? '#76ebd4' : sunlit, 3.5, arm, piston)
      tire(ctx, project, axes, wheel)
    }
  }
  ctx.restore()
}
