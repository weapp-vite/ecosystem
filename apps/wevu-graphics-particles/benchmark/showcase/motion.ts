import type { Showcase } from './contract'
import { createMorphTargets3D, createMotionMachine, createTwoBoneIK3D } from '@wevu/pixijs/studio'

const modes = ['逐光', '追远', '小憩'] as const
const sides = [-1, 1]
const ice = '#ccfff9'
const mint = '#56f1d7'
const amber = '#ffba58'
const ink = '#0b1933'
const tau = Math.PI * 2

/** 两条关节触须分别求解，背鳍和腹鳍共用一片带深度的扇形网格。 */
export const motion: Showcase = {
  title: '追光机械乌贼',
  kind: '2d',
  actions: modes,
  create(canvas) {
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D
    const arm = createTwoBoneIK3D({ upper: 78, lower: 67, maxBend: 2.65 })
    const target = new Float32Array(3)
    const pole = new Float32Array(3)
    const morph = createMorphTargets3D({
      positions: [-31, 2, 0, -69, 16, 5, -50, 32, 8, -24, 36, 4, -4, 26, 0, 9, 12, 0],
      normals: [0, 0, 1, -0.6, 0, 0.8, -0.8, 0, 0.6, -0.3, 0, 0.95, 0.6, 0, 0.8, 0, 0, 1],
    }, [
      {
        positions: [0, 0, 0, -9, 16, 4, -11, 31, 18, -2, 35, 11, 6, 22, 3, 0, 0, 0],
        normals: [0, 0, 0, 0.4, -0.5, 0, 0.6, -0.6, 0.3, 0.5, -0.4, 0, 0.2, -0.3, 0, 0, 0, 0],
      },
      {
        positions: [0, 0, 0, -16, -9, -8, -25, -11, -16, -21, -9, -7, -8, -5, 0, 0, 0, 0],
        normals: [0, 0, 0, -0.2, 0, -0.3, 0, 0.7, 0.2, -0.3, 0.5, -0.4, 0, 0.3, 0, 0, 0, 0],
      },
    ])
    let selected: string = modes[0]
    // 姿态通道：展鳍、后掠、眼睛开度、前探距离。
    const machine = createMotionMachine({
      initial: selected,
      channels: 4,
      states: {
        逐光(t, pose) {
          pose[0] = 0.58 + 0.25 * Math.sin(t * tau)
          pose[1] = 0.25
          pose[2] = 0.87
          pose[3] = 3 * Math.sin(t * tau)
        },
        追远(t, pose) {
          pose[0] = 0.2 + 0.14 * Math.sin(2 * t * tau)
          pose[1] = 1
          pose[2] = 1
          pose[3] = 16 + 4 * Math.sin(2 * t * tau)
        },
        小憩(t, pose) {
          pose[0] = 0.13 + 0.1 * Math.sin(t * Math.PI)
          pose[1] = 0.1
          pose[2] = 0.06
          pose[3] = -8
        },
        鼓鳍(t, pose) {
          pose[0] = 1 + 0.12 * Math.sin(t * tau)
          pose[1] = 0
          pose[2] = 1
          pose[3] = 9
        },
      },
      transitions: [
        ...modes.map(from => ({ from, to: '鼓鳍', event: '闪光', duration: 0.45 })),
        ...modes.map(to => ({ from: '鼓鳍', to, when: (t: number) => t >= 1 && to === selected, duration: 0.65 })),
      ],
    })
    const weights = machine.pose.subarray(0, 2)

    function disc(x: number, y: number, radius: number, color: string) {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(x, y, radius, 0, tau)
      ctx.fill()
    }
    function segment(x: number, y: number, u: number, v: number, width: number, color: string) {
      ctx.lineWidth = width
      ctx.strokeStyle = color
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(u, v)
      ctx.stroke()
    }
    function triangle(x: number, y: number, u: number, v: number, a: number, b: number, color: string) {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(u, v)
      ctx.lineTo(a, b)
      ctx.fill()
    }
    function backdrop(t: number) {
      ctx.fillStyle = '#10192f'
      ctx.fillRect(0, 0, 384, 288)
      triangle(60, 0, 140, 0, -18, 266, '#142740')
      triangle(169, 0, 194, 0, 59, 213, '#142740')
      triangle(310, 0, 398, 0, 172, 275, '#13243b')
      for (let i = 0; i < 33; i++) {
        const x = (i * 137) % 384 + 5 * Math.sin(i + t)
        const y = 296 - ((i * 41 + t * (6 + i % 5)) % 304)
        const r = 1 + i % 4
        disc(x, y, r, '#315875')
        if (r > 2) {
          disc(x + 0.5, y + 0.5, r - 1, '#142740')
        }
      }
      for (let i = 0; i < 17; i++) {
        const x = i * 24
        const h = 22 + 18 * Math.cos(i * 1.45) + 25 * Math.abs(x - 192) / 192
        triangle(x - 26, 288, x + 26, 288, x + 13 * Math.sin(i), 288 - h, '#173955')
        triangle(x - 13, 288, x + 21, 288, x - 12, 288 - h * 0.75, '#0b233e')
      }
    }
    function fin(x: number, y: number, side: number, vertices: Float32Array, normals: Float32Array) {
      let px = x + vertices[0]!
      let py = y + vertices[1]! * side
      for (let i = 3; i < vertices.length; i += 3) {
        const u = x + vertices[i]! + vertices[i + 2]! * 0.3
        const v = y + side * vertices[i + 1]! - vertices[i + 2]! * 0.18
        const light = normals[i + 2]! * 0.8 - normals[i]! * 0.5
        triangle(x, y, px, py, u, v, light > 0.88 ? '#3ecac5' : light > 0.61 ? '#228bad' : '#285b89')
        segment(px, py, u, v, 2, mint)
        segment(x, y, u, v, 1, '#70e6d7')
        disc(u, v, 2.4, ice)
        px = u
        py = v
      }
    }
    function joint(x: number, y: number, u: number, v: number, width: number) {
      segment(x, y, u, v, width + 5, ink)
      segment(x, y, u, v, width, '#4697ac')
      segment(x, y - 2, u, v - 2, width * 0.4, ice)
      disc(u, v, width, ink)
      disc(u, v, width - 2, mint)
      disc(u, v, width * 0.37, '#235178')
    }
    return {
      render(t, action) {
        selected = modes[action]!
        // 周期内只有两个跳转点；按绝对时间分段采样，拖动或回放时无需重跑中间帧。
        const phase = t % 4
        machine.reset(selected)
        machine.update(Math.min(phase, 1))
        if (phase >= 1) {
          machine.update(Math.min(phase - 1, 1), '闪光')
        }
        if (phase >= 2) {
          machine.update(phase - 2)
        }
        const pose = machine.pose
        const x = 108 + pose[3]!
        const y = 140 + 9 * Math.sin(t * 1.65) + (action === 2 ? 25 : 0)
        const gx = action === 1 ? 337 + 11 * Math.cos(4 * t) : action === 2 ? 212 + 8 * Math.cos(t) : 260 + 18 * Math.cos(t * 1.8)
        const gy = action === 1 ? 74 + 32 * Math.sin(3 * t) : action === 2 ? 189 + 12 * Math.sin(t) : 130 + 42 * Math.sin(t * 1.8)
        const depth = Math.sin(t * 2) * 26
        const mesh = morph(weights)
        backdrop(t)
        let miss = 0
        for (const side of sides) {
          fin(x, y, side, mesh.positions, mesh.normals!)
          const sx = x + 30
          const sy = y + side * 16
          target[0] = gx - sx - depth * 0.3
          target[1] = gy - sy + side * 17 + depth * 0.18
          target[2] = depth
          pole[1] = side * 100
          pole[2] = 38 * Math.cos(1.8 * t)
          const { elbow, end, error } = arm.solve(target, pole)
          miss = Math.max(miss, error)
          const ex = sx + elbow[0]! + elbow[2]! * 0.3
          const ey = sy + elbow[1]! - elbow[2]! * 0.18
          joint(sx, sy, ex, ey, 11)
          joint(ex, ey, sx + end[0]! + end[2]! * 0.3, sy + end[1]! - end[2]! * 0.18, 7)
          disc(ex, ey, 3, amber)
        }
        // 陶瓷头罩和追踪目标的目镜。
        disc(x, y, 46, ink)
        disc(x, y, 43, '#54b9bf')
        disc(x, y - 4, 39, ice)
        disc(x + 10, y, 33, '#236184')
        disc(x + 13, y, 29, ink)
        disc(x - 36, y, 13, '#21648a')
        disc(x - 36, y, 8, mint)
        disc(x - 36, y, 4, ice)
        for (const side of sides) {
          const eye = x + 14 + side * 11
          const open = pose[2]! * 5
          const gaze = (gy - y) * 0.06
          segment(eye, y + gaze - open, eye, y + gaze + open, 7, mint)
          disc(eye, y + gaze - open, 3.5, mint)
          disc(eye, y + gaze + open, 3.5, mint)
          segment(eye - 2, y + 13, eye + 3, y + 13, 2, amber)
        }
        const pulse = 1 - Math.min(1, Math.abs(phase - 1.4) * 1.6)
        disc(gx, gy, 28 + pulse * 22, 'rgba(255,178,70,0.09)')
        disc(gx, gy, 13 + pulse * 7, 'rgba(255,178,70,0.25)')
        for (const side of sides) {
          triangle(gx - 6, gy, gx + 6, gy, gx, gy + side * 15, amber)
          triangle(gx, gy - 5, gx, gy + 5, gx + side * 12, gy, '#ffe2a0')
        }
        disc(gx, gy, 4, '#fffad7')
        return `${machine.state} · 展鳍 ${Math.round(weights[0]! * 100)}% · ${miss > 0.1 ? `差 ${miss.toFixed(1)} 单位` : '双臂触达'}`
      },
      dispose() {
        ctx.clearRect(0, 0, 384, 288)
      },
    }
  },
}
