import type { ConvexBody3D } from '@wevu/pixijs/studio'
import type { Cylinder3D, SurfaceContact3D, TriangleMesh3D } from '@wevu/pixijs/studio/simulation'
import type { Showcase } from './contract'
import { createConvexHull3D } from '@wevu/pixijs/studio'
import { createCylinder3D, createHeightfield3D, createRaycastWheel3D, createTriangleMesh3D, penetration3D } from '@wevu/pixijs/studio/simulation'

const navy = '#10192f'
const mint = '#7ee6cf'
const amber = '#ffcc80'
const scale = 46
const axle = 1.13
const radius = 0.43
const spacing = 0.5
const baseline = 215
const dt = 1 / 120
const columns = 161

type Point = [number, number, number]

export const surfaces: Showcase = {
  title: '月脊越野车',
  kind: '2d',
  actions: ['越野', '冰面', '接触探针', '穿透解算', '旋筒拦截'],
  create(canvas) {
    const ctx = (canvas as unknown as HTMLCanvasElement).getContext('2d')!
    const heights = new Float64Array(columns * 2)
    for (let i = 0; i < columns; i++) {
      const x = Math.max(0, i * spacing - 5)
      heights[i] = heights[i + columns] = 0.39 * Math.sin(1.1 * x) + 0.14 * Math.sin(2.6 * x) + 0.055 * Math.sin(4.6 * x)
    }
    const ground = createHeightfield3D(heights, columns, spacing)
    const tire = createCylinder3D(radius, 0.12, { rotation: [Math.PI / 2, 0, 0] })
    const mount: Point = [0, 0, spacing / 2]
    const velocity: Point = [0, 0, 0]
    const forward: Point = [1, 0, 0]
    const input = { mount, velocity, forward, driveTorque: 0 }
    function spawn(ice: boolean) {
      const settings = { mass: 130, radius, restLength: 0.8, stiffness: 5600, damping: 690, inertia: 1.2, friction: ice ? 0.1 : 1.15, angularVelocity: 2 / radius }
      return {
        x: 4,
        y: radius + settings.restLength - settings.mass * 9.81 / settings.stiffness,
        vx: 2,
        vy: 0,
        pitch: 0,
        omega: 0,
        wheels: [createRaycastWheel3D(settings), createRaycastWheel3D(settings)],
      }
    }
    let car = spawn(false)
    let frame = 0
    let mode = 0
    function step(seconds: number) {
      let fx = 0
      let fy = 0
      let torque = 0
      input.driveTorque = Math.max(-140, Math.min(245, (5.7 - car.vx) * 160))
      for (let i = 0; i < 2; i++) {
        const arm = i ? axle : -axle
        const dx = arm * Math.cos(car.pitch)
        const dy = arm * Math.sin(car.pitch)
        mount[0] = car.x + dx
        mount[1] = car.y + dy
        velocity[0] = car.vx - car.omega * dy
        velocity[1] = car.vy + car.omega * dx
        const force = car.wheels[i]!.step(seconds, ground, input)
        fx += force[0]
        fy += force[1]
        torque += force[1] * dx - force[0] * dy
      }
      car.vx += fx * seconds / 260
      car.vy += (fy / 260 - 9.81) * seconds
      car.omega += torque * seconds / 220
      car.x += car.vx * seconds
      car.y += car.vy * seconds
      car.pitch += car.omega * seconds
    }
    function disc(x: number, y: number, r: number, color: string) {
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fillStyle = color
      ctx.fill()
    }
    function line(x: number, y: number, u: number, v: number, color: string, width: number) {
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(u, v)
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.stroke()
    }
    function landscape(left: number, road: string) {
      ctx.fillStyle = navy
      ctx.fillRect(0, 0, 384, 288)
      for (let i = 0; i < 34; i++) {
        disc((i * 107 + 13) % 384, 10 + i * 47 % 90, i % 6 ? 0.8 : 1.5, '#7da0be')
      }
      disc(303, 75, 38, amber)
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = navy
        ctx.fillRect(260, 72 + i * 8, 85, 1 + i * 0.65)
      }
      for (let j = 0; j < 2; j++) {
        ctx.beginPath()
        ctx.moveTo(0, 288)
        for (let x = 0; x <= 400; x += 8) {
          const t = x * 0.032 + left * (0.18 + j * 0.27) + j * 4
          ctx.lineTo(x, 112 + j * 36 + 23 * Math.sin(t) + 8 * Math.sin(t * 2.5))
        }
        ctx.lineTo(400, 288)
        ctx.fillStyle = j ? '#24455e' : '#1b304c'
        ctx.fill()
      }
      const start = Math.floor(left / spacing)
      ctx.beginPath()
      ctx.moveTo(-30, 288)
      for (let i = start; i < start + 20; i++) {
        ctx.lineTo((i * spacing - left) * scale, baseline - heights[i]! * scale)
      }
      ctx.lineTo(420, 288)
      ctx.fillStyle = '#14283c'
      ctx.fill()
      ctx.strokeStyle = road
      ctx.lineWidth = 3
      ctx.stroke()
      for (let i = start; i < start + 19; i++) {
        const x = (i * spacing - left) * scale
        const y = baseline - heights[i]! * scale
        const next = baseline - heights[i + 1]! * scale
        line(x, y + 6, x + 23, next + 6, '#3a6477', 2)
        line(x, y + 9, x + 23, next + 39, '#264760', 1)
        line(x, y + 39, x + 23, next + 39, '#264760', 1)
        if (i % 4 === 0) {
          disc(x, y + 22, 2, '#51829c')
        }
      }
    }
    function chassis(y: number) {
      ctx.save()
      ctx.translate(174, y)
      ctx.rotate(-car.pitch)
      const body = mode === 1 ? '#9eddf8' : mint
      ctx.beginPath()
      ctx.moveTo(-74, -15)
      ctx.lineTo(-40, -19)
      ctx.lineTo(-23, -44)
      ctx.lineTo(12, -44)
      ctx.lineTo(41, -21)
      ctx.lineTo(70, -15)
      ctx.lineTo(76, -5)
      ctx.lineTo(60, 3)
      ctx.lineTo(-67, 3)
      ctx.closePath()
      ctx.fillStyle = body
      ctx.fill()
      ctx.beginPath()
      ctx.moveTo(-31, -20)
      ctx.lineTo(-19, -39)
      ctx.lineTo(10, -39)
      ctx.lineTo(32, -20)
      ctx.closePath()
      ctx.fillStyle = navy
      ctx.fill()
      line(-9, -40, -11, -19, body, 4)
      line(-64, -12, 37, -12, '#399797', 3)
      line(-53, -17, -59, -40, '#cee9ef', 2)
      disc(-59, -40, 4, amber)
      ctx.fillStyle = amber
      ctx.fillRect(60, -12, 12, 6)
      line(-64, 2, 65, 2, navy, 4)
      for (let i = 0; i < 3; i++) {
        line(33 + i * 6, -14, 30 + i * 6, -6, navy, 3)
      }
      ctx.restore()
    }
    function wheels(left: number) {
      let contacts = 0
      for (const wheel of car.wheels) {
        const x = (wheel.center[0] - left) * scale
        const y = baseline - wheel.center[1] * scale
        const drop = (0.8 - wheel.compression) * scale
        const top = y - drop
        line(x, top, x, y, navy, 10)
        for (let i = 0; i < 7; i++) {
          const side = i % 2 ? -5 : 5
          line(x - side, top + drop * i / 7, x + side, top + drop * (i + 1) / 7, amber, 2.5)
        }
        line(x + (x < 174 ? 22 : -22), top, x, y, '#81a5bd', 3)
        disc(x, y, radius * scale, navy)
        disc(x, y, 14, '#466581')
        disc(x, y, 11, navy)
        for (let i = 0; i < 6; i++) {
          const a = wheel.angle + i * Math.PI / 3
          line(x, y, x + Math.cos(a) * 11, y + Math.sin(a) * 11, mint, 2.5)
          line(x + Math.cos(a) * 16, y + Math.sin(a) * 16, x + Math.cos(a) * 19, y + Math.sin(a) * 19, '#65879a', 3)
        }
        disc(x, y, 5, amber)
        if (mode === 2) {
          tire.position[0] = wheel.center[0]
          tire.position[1] = wheel.center[1]
          tire.position[2] = wheel.center[2]
          const hit = ground.collide(tire)
          if (hit) {
            contacts++
            const nx = hit.normal[0]
            const ny = -hit.normal[1]
            line(x - nx * 20, y - ny * 20, x + nx * 36, y + ny * 36, '#fff3ce', 2)
            disc(x - nx * 20, y - ny * 20, 4, amber)
            disc(x + nx * 36, y + ny * 36, 3, mint)
          }
        }
      }
      return contacts
    }
    // 放大轮胎截面。车挡沿 Z 轴挤出，厚度大于轮胎直径，正视图可直接量取分离位移。
    const rim = [[-1.52, -0.76], [1.52, -0.76], [1.12, 0.08], [-0.8, 0.54]] as const
    const zoom = 105
    let manual = false
    function createStop() {
      const points: Point[] = []
      for (const [x, y] of rim) {
        points.push([x, y, -1], [x, y, 1])
      }
      return createConvexHull3D(points)
    }
    let stop: ConvexBody3D | undefined
    function inspect(time: number) {
      if (!manual) {
        const x = 0.12 + 1.12 * Math.sin(time * 0.78)
        tire.position[0] = x
        tire.position[1] = 0.48 - 0.24 * x + 0.11 * Math.cos(time * 2)
      }
      tire.position[2] = 0
      stop ??= createStop()
      const hit = penetration3D(tire, stop)
      const x = 192 + tire.position[0] * zoom
      const y = 166 - tire.position[1] * zoom
      const r = radius * zoom
      landscape(0, mint)
      ctx.beginPath()
      for (const [u, v] of rim) {
        ctx.lineTo(192 + u * zoom, 166 - v * zoom)
      }
      ctx.closePath()
      ctx.fillStyle = '#24455e'
      ctx.fill()
      ctx.strokeStyle = amber
      ctx.lineWidth = 3
      ctx.stroke()
      for (let i = 0; i < 8; i++) {
        const u = 74 + i * 32
        line(u, 232, u + 22, 191, '#3a6477', 8)
      }
      disc(x, y, r, amber)
      disc(x, y, r - 3, '#466581')
      const dx = hit ? hit.normal[0] * hit.depth * zoom : 0
      const dy = hit ? -hit.normal[1] * hit.depth * zoom : 0
      const cx = x + dx
      const cy = y + dy
      disc(cx, cy, r, mint)
      disc(cx, cy, r - 4, navy)
      disc(cx, cy, r - 12, '#466581')
      disc(cx, cy, r - 18, navy)
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4 + x / r
        line(cx, cy, cx + 28 * Math.cos(a), cy + 28 * Math.sin(a), mint, 4)
      }
      disc(cx, cy, 9, amber)
      if (!hit) {
        return 'EPA 已分离 · 拖动轮胎'
      }
      const ax = 192 + hit.pointA[0] * zoom
      const ay = 166 - hit.pointA[1] * zoom
      const bx = 192 + hit.pointB[0] * zoom
      const by = 166 - hit.pointB[1] * zoom
      line(ax, ay, bx, by, navy, 6)
      line(ax, ay, bx, by, '#fff3ce', 2)
      disc(ax, ay, 5, amber)
      disc(bx, by, 5, mint)
      for (const side of [-1, 1]) {
        line(bx, by, bx - 10 * hit.normal[0] + side * 6 * hit.normal[1], by + 10 * hit.normal[1] + side * 6 * hit.normal[0], mint, 3)
      }
      return `EPA 分离 ${(hit.depth * 100).toFixed(1)} cm · 拖动轮胎`
    }
    // 从侧面观察绕 Z 转半圈的实心圆柱。首尾都与薄墙分离；第一次相交
    // 可能在两帧之间。只有移动墙面才重算整条运动轨迹。
    let gate = 1.32
    let arm: Cylinder3D | undefined
    let panel: TriangleMesh3D | undefined
    let crossing: SurfaceContact3D | null | undefined
    function sweep(time: number) {
      arm ??= createCylinder3D(0.19, 1.42)
      if (crossing === undefined) {
        // 固定挡板坐标系，点按时只移动圆柱起点，不重建三角树。
        panel ??= createTriangleMesh3D([0, -1.75, -1, 0, -1.75, 1, 0, 1.75, 1, 0, 1.75, -1], [0, 1, 2, 0, 2, 3])
        arm.position[0] = -0.4 - gate
        crossing = panel.sweepMotion(arm, { delta: [0.8, 0, 0], rotation: { axis: [0, 0, 1], angle: -Math.PI } })
      }
      const reach = 65
      const wall = 183 + gate * reach
      const t = Math.min((time % 2.5) / 1.6, crossing?.time ?? 1)
      const x = 183 + (0.8 * t - 0.4) * reach
      const h = arm.halfLength * reach
      const r = arm.radius * reach
      const stopped = crossing && t === crossing.time
      landscape(0, mint)
      ctx.fillStyle = '#203c55'
      ctx.fillRect(wall, 28, 9, 228)
      line(wall, 28, wall, 256, crossing ? amber : mint, 3)
      for (let y = 33; y < 252; y += 14) {
        line(wall + 2, y + 5, wall + 8, y, '#80a7b8', 2)
      }
      for (let i = 0; i <= 32; i++) {
        const a = i * Math.PI / 32
        const u = 183 + (0.8 * i / 32 - 0.4) * reach
        disc(u + h * Math.sin(a), 142 - h * Math.cos(a), 1.7, i / 32 <= t ? mint : '#6c8096')
      }
      ctx.save()
      ctx.translate(x, 142)
      ctx.rotate(t * Math.PI)
      ctx.fillStyle = stopped ? amber : mint
      ctx.fillRect(-r, -h, 2 * r, 2 * h)
      ctx.fillStyle = '#234866'
      for (const y of [-h + 7, h - 13]) {
        ctx.fillRect(-r, y, 2 * r, 6)
      }
      line(-r + 4, -h + 17, -r + 4, h - 17, '#e1fff9', 2)
      ctx.restore()
      disc(x, 142, 20, navy)
      disc(x, 142, 15, '#507e9c')
      disc(x, 142, 6, mint)
      if (crossing && stopped) {
        const a = Math.PI * t
        const y = 142 - h * Math.cos(a) + Math.sign(Math.cos(a)) * r * Math.sin(a)
        line(wall, y, wall + crossing.normal[0] * 44, y - crossing.normal[1] * 44, '#ff775f', 3)
        disc(wall, y, 7, navy)
        disc(wall, y, 4, '#fff3ce')
      }
      return `圆柱 CCD · ${crossing ? `首撞 ${(crossing.time * 100).toFixed(2)}%` : '通过'} · 点按移动挡板`
    }
    return {
      dragAction: 3,
      reset() {
        manual = false
        gate = 1.32
        crossing = undefined
      },
      pick(x, y) {
        if (mode === 4) {
          gate = Math.max(0.85, Math.min(2.48, (x - 183) / 65))
          crossing = undefined
        }
        if (mode === 3) {
          manual = true
          tire.position[0] = Math.max(-1.2, Math.min(1.2, (x - 192) / zoom))
          tire.position[1] = Math.max(0, Math.min(1.06, (166 - y) / zoom))
        }
      },
      render(time, action) {
        if (action === 4) {
          mode = action
          return sweep(time)
        }
        if (action === 3) {
          if (mode !== action) {
            mode = action
            manual = false
          }
          return inspect(time)
        }
        const target = Math.floor(time / dt) % 960
        if (action !== mode || target < frame) {
          car = spawn(action === 1)
          mode = action
          frame = 0
        }
        while (frame < target) {
          step(dt)
          frame++
        }
        step(0)
        const left = car.x - 174 / scale
        landscape(left, mode === 1 ? '#9eddf8' : mint)
        chassis(baseline - car.y * scale)
        const contacts = wheels(left)
        const compression = car.wheels[1]!.compression
        return mode === 2 ? `圆柱触地 ${contacts}/2 · 前悬 ${(100 * compression).toFixed(0)} cm` : `车速 ${car.vx.toFixed(1)} m/s · 前悬 ${(100 * compression).toFixed(0)} cm`
      },
      dispose() {
        ctx.clearRect(0, 0, 384, 288)
      },
    }
  },
}
