import type { WasmJointBody3D } from '@wevu/pixijs/studio/simulation'
import type { Showcase } from './contract'
import initJoints from '@wevu/pixijs/dense3d-joints.wasm?init'
import { createPhysicsReplay } from '@wevu/pixijs/studio/replay'
import { createWasmJointWorld3D } from '@wevu/pixijs/studio/simulation'

const mint = '#7ee6cf'
const amber = '#ffcc80'
const navy = '#10192f'
const span = 3.1
const half = 1.34
const scale = 54
const beam = 56
const dt = 1 / 60
const trail = 26
const swingSteps = 120

export const constraints: Showcase = {
  title: '双摆共振',
  kind: '2d',
  actions: ['铰链摆动', '弹簧耦合', '冲量唤醒', '倒放'],
  async create(canvas) {
    const ctx = (canvas as unknown as HTMLCanvasElement).getContext('2d')!
    const world = createWasmJointWorld3D(await initJoints({}), { step: dt, maxSteps: 32, gravity: [0, -12, 0], sleep: { delay: 0.2 } })
    const bobs: WasmJointBody3D[] = []
    const history = new Float32Array(4 * trail)
    const pulse = [2.4, 0, 0] as const
    let replay: ReturnType<typeof recordSwing> | undefined
    let mode = -1
    let frame = 0

    function reset(action: number) {
      replay?.tape.leave()
      replay = undefined
      mode = action
      frame = 0
      world.clear()
      bobs.length = 0
      for (const side of [-1, 1]) {
        const x = side * span / 2
        const angle = mode === 2 ? 0 : side < 0 ? -0.49 : mode === 1 ? 0 : 0.32
        const dx = half * Math.sin(angle)
        const dy = -half * Math.cos(angle)
        const pin = world.add({ position: [x, 0, 0], radius: 0.1, mass: 0 })
        const arm = world.add({ position: [x + dx, dy, 0], rotation: [0, 0, angle], halfSize: [0.08, half, 0.08], mass: 0.45 })
        const bob = world.add({ position: [x + dx * 2, dy * 2, 0], radius: 0.32 })
        world.addJoint(pin, arm, { type: 'hinge', anchorB: [0, half, 0] })
        world.addJoint(arm, bob, { type: 'distance', length: 0, anchorA: [0, -half, 0] })
        bobs.push(bob)
      }
      if (mode !== 0) {
        world.addJoint(bobs[0]!, bobs[1]!, { type: 'spring', length: span, stiffness: 6, damping: 0.21 })
      }
      if (mode === 2) {
        world.advance(30 * dt)
      }
    }

    function record(out = history, index = frame % trail) {
      for (let i = 0; i < 2; i++) {
        const p = bobs[i]!.position
        const offset = index * 4 + 2 * i
        out[offset] = 192 + scale * (p[0]! + 0.32 * p[2]!)
        out[offset + 1] = beam - scale * (p[1]! - 0.18 * p[2]!)
      }
    }

    // 内核只推进完整固定步。录制定长内存，以两颗摆球的位置和线速度校验每一重放步。
    function recordSwing() {
      const words = bobs.flatMap(b => [b.position, b.velocity].map(v => new Uint32Array(v.buffer, v.byteOffset, v.length * 2)))
      const recording = createPhysicsReplay<number>({
        memory: bobs[0]!.position.buffer,
        scene: 'coupled-pendulum-v1/60',
        keyInterval: 30,
        maxSteps: swingSteps,
        validate: value => value === 0 || value === 1,
        step(which) {
          if (which !== undefined) {
            world.impulse(bobs[which]!, pulse)
          }
          world.advance(dt)
        },
        checksum() {
          let hash = 0
          for (const view of words) {
            for (const word of view) {
              hash = Math.imul(hash ^ word, 16777619)
            }
          }
          return hash >>> 0
        },
      })
      const recordedTrail = new Float32Array((swingSteps + 1) * 4)
      record(recordedTrail, 0)
      for (let i = 0; i < swingSteps; i++) {
        recording.step(i === 24 ? 1 : i === 78 ? 0 : undefined)
        record(recordedTrail, i + 1)
      }
      return { tape: recording, recordedTrail }
    }

    function disc(x: number, y: number, r: number, color: string) {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    }

    function line(x: number, y: number, u: number, v: number, width: number, color: string) {
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(u, v)
      ctx.lineWidth = width
      ctx.strokeStyle = color
      ctx.stroke()
    }

    function dial(x: number) {
      const radius = half * scale * 2
      ctx.beginPath()
      ctx.arc(x, beam, radius, Math.PI / 2 - 0.64, Math.PI / 2 + 0.64)
      ctx.strokeStyle = '#304561'
      ctx.lineWidth = 1
      ctx.stroke()
      for (let i = -9; i <= 9; i++) {
        const dx = Math.sin(i * 0.07)
        const dy = Math.cos(i * 0.07)
        const end = radius + (i % 3 ? 5 : 10)
        line(x + dx * radius, beam + dy * radius, x + dx * end, beam + dy * end, 2, '#436687')
      }
    }

    function spring(o: number) {
      const x = history[o]!
      const y = history[o + 1]!
      const dx = history[o + 2]! - x
      const dy = history[o + 3]! - y
      const k = 7 / Math.hypot(dx, dy)
      ctx.beginPath()
      ctx.moveTo(x, y)
      for (let i = 2; i < 19; i++) {
        const bend = i % 2 ? k : -k
        ctx.lineTo(x + dx * i / 20 - dy * bend, y + dy * i / 20 + dx * bend)
      }
      ctx.lineTo(x + dx, y + dy)
      ctx.lineWidth = 2.5
      ctx.strokeStyle = '#d1ebf8'
      ctx.stroke()
    }

    function pendulum(i: number, color: string) {
      const pin = 192 + (i - 0.5) * span * scale
      const offset = frame % trail * 4 + i * 2
      const x = history[offset]!
      const y = history[offset + 1]!
      for (let n = Math.min(frame, trail - 1); n > 0; n--) {
        const j = (frame - n) % trail * 4 + i * 2
        ctx.globalAlpha = (1 - n / trail) * 0.42
        disc(history[j]!, history[j + 1]!, 1 + 4 * (1 - n / trail), color)
      }
      ctx.globalAlpha = 1
      line(pin, beam, x, y, 11, '#344e69')
      line(pin, beam, x, y, 4, color)
      disc(pin, beam, 13, '#243957')
      disc(pin, beam, 8, color)
      disc(pin, beam, 4, navy)
      disc(x + 2, y + 5, 20, '#080f23')
      disc(x, y, 20, color)
      disc(x, y, 16, '#172943')
      disc(x, y, bobs[i]!.sleeping ? 5 : 12, color)
      disc(x - 3, y - 4, 3, '#eff8ff')
      const speed = bobs[i]!.velocity[0]!
      const length = Math.min(Math.abs(speed) * 13, 66)
      line(pin - 68, 256, pin + 68, 256, 4, '#2b415e')
      line(pin, 256, pin + Math.sign(speed) * length, 256, 4, color)
      line(pin, 249, pin, 263, 2, '#d1ebf8')
    }

    return {
      render(time, action) {
        const target = Math.floor(time / dt) % (action === 3 ? swingSteps + 1 : 360)
        if (mode !== action || (!replay && target < frame)) {
          reset(action)
          if (action === 3) {
            replay = recordSwing()
            frame = -1
          }
          else {
            record()
          }
        }
        if (replay) {
          const { tape, recordedTrail } = replay
          // 只恢复目标物理步；快进或循环时从录制的投影补齐拖尾，不重算每个中间姿态。
          const start = target < frame ? 0 : Math.max(frame + 1, target - trail + 1)
          for (let i = start; i < target; i++) {
            const src = (tape.length - i) * 4
            const dst = i % trail * 4
            for (let j = 0; j < 4; j++) {
              history[dst + j] = recordedTrail[src + j]!
            }
          }
          frame = target
          tape.seek(tape.length - frame)
          record()
        }
        else {
          while (frame < target) {
            if (mode === 2 && frame === 42) {
              world.impulse(bobs[0]!, pulse)
            }
            world.advance(dt)
            frame++
            record()
          }
        }
        ctx.fillStyle = navy
        ctx.fillRect(0, 0, 384, 288)
        ctx.lineCap = 'round'
        line(47, beam, 337, beam, 18, '#223b5a')
        line(47, beam - 7, 337, beam - 7, 3, '#517294')
        for (let i = 0; i < 2; i++) {
          const x = 192 + (i - 0.5) * span * scale
          line(x - 23, 26, x, beam, 5, '#426384')
          line(x + 23, 26, x, beam, 5, '#426384')
          dial(x)
        }
        if (mode !== 0) {
          spring(frame % trail * 4)
        }
        pendulum(0, mint)
        pendulum(1, amber)
        if (replay) {
          const { tape } = replay
          return `WASM 倒放 · 第 ${tape.index} / ${tape.length} 步 · ${tape.keys} 个快照`
        }
        const left = bobs[0]!
        const right = bobs[1]!
        const speed = Math.max(Math.abs(left.velocity[0]!), Math.abs(right.velocity[0]!))
        const sleeping = Number(left.sleeping) + Number(right.sleeping)
        return `WASM · ${world.jointCount} 关节 · ${sleeping ? `${sleeping} 球休眠` : `横速 ${speed.toFixed(2)}`}`
      },
      dispose() {
        replay?.tape.leave()
        replay = undefined
        world.clear()
        bobs.length = 0
        ctx.clearRect(0, 0, 384, 288)
      },
    }
  },
}
