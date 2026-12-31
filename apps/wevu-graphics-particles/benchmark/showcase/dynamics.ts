import type { ConvexHit3D } from '@wevu/pixijs/studio'
import type { Showcase } from './contract'
import { createCapsule3D, createCharacterController3D, createConvexHull3D, sweepConvexMotion3D } from '@wevu/pixijs/studio'
import { createHeightfield3D } from '@wevu/pixijs/studio/simulation'

const ice = '#a6efff'
const mint = '#60ffce'
const amber = '#ffbf64'
const scale = 24
const base = 233
const radius = 0.48
const halfLength = 0.45
const wallX = 14.3

// 碰撞和绘制共用坡面与平台的截面，Z 轴向前后各挤出两个单位。
function prism(left: number, right: number, low: number, high: number, bottom: number) {
  const points: [number, number, number][] = []
  for (const z of [-2, 2]) {
    points.push([left, low, z], [right, high, z], [left, bottom, z], [right, bottom, z])
  }
  return { left, right, low, high, body: createConvexHull3D(points) }
}

export const dynamics: Showcase = {
  title: '冰脊胶囊人',
  kind: '2d',
  actions: ['沿坡攀登', '跳跃越坡', '极速拦截', '旋转拦截', '地形飞跃'],
  create(canvas) {
    const ctx = (canvas as unknown as HTMLCanvasElement).getContext('2d')!
    const terrain = [prism(-1, 4, 0, 0, -3), prism(4, 10, 0, 3, -3), prism(10, 17, 3, 3, -3)]
    const barrier = prism(wallX, wallX + 0.22, 7, 7, 3)
    const obstacles = [...terrain.map(tile => tile.body), barrier.body]
    const ridge = [0, 0, 0, 0.4, 0.8, 1.2, 1.6, 1.6, 0, -0.5, 0, 0.5, 1, 1.5, 2, 2, 2]
    const tiles = ridge.slice(1).map((high, left) => ({ left, right: left + 1, low: ridge[left]!, high }))
    const pass = [createHeightfield3D([...ridge, ...ridge], ridge.length, 1, { position: [0, 0, -0.5] })]
    function spawn(mode: number) {
      const character = createCharacterController3D({
        radius,
        halfLength,
        position: [mode === 2 ? 10.9 : mode === 1 ? 3 : 1.6, radius + halfLength + (mode === 2 ? 3 : 0), 0],
        gravity: 18,
        jumpSpeed: 10,
      })
      character.move(0, mode === 4 ? pass : obstacles)
      return character
    }
    let actor = spawn(0)
    let mode = 0
    let frame = 0
    let impact: ConvexHit3D | null = null
    let impactFrame = 0
    const trail: [number, number][] = []

    function simulate(target: number, action: number) {
      if (action !== mode || target < frame) {
        mode = action
        actor = spawn(mode)
        frame = 0
        impact = null
        trail.length = 0
      }
      while (frame < target) {
        frame++
        const x = mode === 2 ? (frame === 10 ? 360 : 0) : (mode === 1 ? 3.7 : 3)
        const jump = mode === 4 ? frame === 48 : mode === 1 && (frame === 4 || frame === 45)
        if (frame % 2 === 0) {
          trail.push([actor.position[0] * scale, base - actor.position[1] * scale])
          if (trail.length > 14) {
            trail.shift()
          }
        }
        const hit = actor.move(1 / 30, mode === 4 ? pass : obstacles, { x, jump })
        if (hit && (!impact || Math.abs(impact.normal[0] - hit.normal[0]) > 0.01)) {
          impact = hit
          impactFrame = frame
        }
      }
    }

    function polygon(color: string, ...xy: number[]) {
      ctx.beginPath()
      ctx.moveTo(xy[0]!, xy[1]!)
      for (let i = 2; i < xy.length; i += 2) {
        ctx.lineTo(xy[i]!, xy[i + 1]!)
      }
      ctx.closePath()
      ctx.fillStyle = color
      ctx.fill()
    }

    function disc(color: string, x: number, y: number, r: number) {
      ctx.beginPath()
      ctx.arc(x, y, r, 0, 2 * Math.PI)
      ctx.fillStyle = color
      ctx.fill()
    }

    function landscape() {
      ctx.fillStyle = '#10192f'
      ctx.fillRect(0, 0, 384, 288)
      for (let i = 0; i < 49; i++) {
        ctx.fillStyle = i % 5 ? '#35557b' : ice
        ctx.fillRect((i * 83) % 383, 8 + (i * i * 13) % 122, 2, 2)
      }
      disc('#203e60', 76, 69, 36)
      disc('#77b4cf', 76, 69, 29)
      disc('#10192f', 87, 61, 27)
      polygon('#1a3051', 0, 150, 43, 112, 91, 152, 159, 62, 215, 126, 285, 75, 384, 156, 384, 288, 0, 288)
      polygon('#284b6c', 159, 62, 189, 142, 226, 139)
      polygon('#5a87a1', 127, 105, 159, 62, 183, 90, 160, 82, 154, 98, 149, 88)
      polygon('#152741', 0, 202, 80, 148, 112, 175, 195, 114, 272, 164, 384, 94, 384, 288, 0, 288)
      for (const tile of mode === 4 ? tiles : terrain) {
        const x = tile.left * scale
        const y = base - tile.low * scale
        const u = tile.right * scale
        const v = base - tile.high * scale
        polygon('#214667', x, y, u, v, u, 288, x, 288)
        polygon('#2d6082', x, y, u, v, (x + u) / 2, 288)
        polygon('#183856', x, y + 25, (x + u) / 2, 288, x, 288)
        polygon('#429ab0', x, y, u, v, u, v + 13, x, y + 13)
        polygon(ice, x, y, u, v, u, v + 4, x, y + 4)
        for (let i = 1; i <= 6; i++) {
          const px = x + i * (u - x) / 7
          const py = y + i * (v - y) / 7
          polygon('#7ac8d8', px, py + 2, px + 4, py + 3, px - 3, py + 9)
        }
      }
      if (mode === 4) {
        for (let i = 1; i < ridge.length; i++) {
          disc(mint, i * scale, base - ridge[i]! * scale + 2, 3)
        }
        return
      }
      const bx = barrier.left * scale
      const by = base - barrier.low * scale
      ctx.fillStyle = amber
      ctx.fillRect(bx, by, (barrier.right - barrier.left) * scale, (barrier.low - 3) * scale)
      ctx.fillRect(bx - 4, by - 4, 14, 5)
      for (let n = 0; n < 5; n++) {
        polygon('#874f41', bx, by + 8 + n * 18, bx + 6, by + 4 + n * 18, bx + 6, by + 11 + n * 18, bx, by + 15 + n * 18)
      }
    }

    function capsule(x: number, y: number, r: number, h: number, accent: string) {
      disc(accent, x, y + h, r)
      ctx.fillStyle = accent
      ctx.fillRect(x - r, y - h, 2 * r, h * 2)
      disc('#e4ffff', x, y - h, r)
      ctx.fillStyle = '#e4ffff'
      ctx.fillRect(x - r, y - h, 2 * r, h + 3)
      polygon('#1e495d', x - 6, y - h - 5, x + 10, y - h - 5, x + 8, y - h + 4, x - 4, y - h + 4)
      ctx.fillStyle = mint
      ctx.fillRect(x + 2, y - h - 3, 4, 5)
      disc('#1e495d', x, y + 10, 5)
      disc('#fff4d7', x, y + 10, 2)
    }

    let intercept: ConvexHit3D | null | undefined
    function rotor(time: number) {
      const length = 112
      const width = 5
      const r = 14
      const h = 17
      const x = 25
      const y = 104
      // 屏幕原点移到转轴，世界 Y 朝上。整次半周扫掠只求一次，任何帧率都停在同一个 TOI。
      if (intercept === undefined) {
        const blade = prism(-length, length, width, width, -width).body
        const target = createCapsule3D(r, h, { position: [x, y, 0] })
        intercept = sweepConvexMotion3D(blade, target, { rotation: { axis: [0, 0, 1], angle: Math.PI } })
      }
      const t = Math.min((time % 3) / 3, intercept?.time ?? 1)
      const angle = t * Math.PI
      const c = Math.cos(angle)
      const s = Math.sin(angle)
      ctx.fillStyle = '#10192f'
      ctx.fillRect(0, 0, 384, 288)
      disc('#1a3051', 192, 144, 126)
      disc('#152741', 192, 144, 116)
      for (let i = 0; i < 72; i++) {
        const a = i * Math.PI / 36
        const swept = (i % 36) / 36 <= t
        disc(swept ? amber : '#5a87a1', 192 + 121 * Math.cos(a), 144 - 121 * Math.sin(a), i % 3 ? 1 : 2.5)
      }
      capsule(192 + x, 144 - y, r, h, mint)
      for (const side of [-1, 1]) {
        const dx = side * length * c
        const dy = -side * length * s
        polygon(amber, 192 - width * s, 144 - width * c, 192 + dx - width * s, 144 + dy - width * c, 192 + dx + width * s, 144 + dy + width * c, 192 + width * s, 144 + width * c)
        disc('#fff4d7', 192 + dx * 0.9, 144 + dy * 0.9, 3)
      }
      disc('#429ab0', 192, 144, 18)
      disc(ice, 192, 144, 13)
      disc('#152741', 192, 144, 7)
      if (intercept && t === intercept.time) {
        const [nx, ny] = intercept.normal
        const px = 192 + x + nx * r
        const py = 144 - y + h - ny * r
        disc('#fff4d7', px, py, 6)
        for (let i = 1; i <= 5; i++) {
          disc(mint, px + nx * 8 * i, py - ny * 8 * i, 2)
        }
      }
      return `旋转 ${(t * 180).toFixed(1)}° · ${intercept ? `TOI ${(intercept.time * 100).toFixed(2)}%` : '未碰撞'}`
    }

    return {
      render(time, action) {
        if (action === 3) {
          return rotor(time)
        }
        simulate(Math.floor(time * 30) % (action === 2 ? 52 : action === 1 ? 103 : 139), action)
        landscape()
        const x = actor.position[0] * scale
        const y = base - actor.position[1] * scale
        const r = radius * scale
        const h = halfLength * scale
        const accent = mode === 1 ? amber : mint
        if (mode === 2) {
          for (let i = 0; i < 3; i++) {
            ctx.fillStyle = i === 1 ? mint : '#409ba5'
            ctx.fillRect(x - 94 + i * 10, y - 8 + i * 8, 84 - i * 10, 2)
          }
        }
        else {
          for (let i = 0; i < trail.length; i++) {
            const p = trail[i]!
            disc(i < 7 ? '#478598' : accent, p[0]!, p[1]!, 1 + i * 0.15)
          }
        }
        capsule(x, y, r, h, accent)
        if (impact && impact.normal[0] < -0.9) {
          const t = (frame - impactFrame) / 30
          for (let j = 0; j < 8; j++) {
            const a = (j / 8 + 0.5) * Math.PI
            const d = 10 + t * 54
            disc(amber, x + r + Math.cos(a) * d, y + Math.sin(a) * d, Math.max(0.3, 3 - 3 * t))
          }
        }
        const angle = actor.groundNormal ? Math.round(Math.acos(Math.min(1, actor.groundNormal[1])) * 180 / Math.PI) : 0
        const state = actor.grounded ? `接地 ${angle}°` : '腾空'
        if (mode === 4) {
          return `高度场 · ${state} · 高度 ${actor.position[1].toFixed(2)}`
        }
        return `${state} · ${impact ? `碰撞时刻 ${(impact.time * 100).toFixed(1)}%` : `高度 ${actor.position[1].toFixed(2)}`}`
      },
      dispose() {
        trail.length = 0
        ctx.clearRect(0, 0, 384, 288)
      },
    }
  },
}
