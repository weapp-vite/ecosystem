import type { CharacterLayer3D } from '@wevu/pixijs/studio/character'
import type { Showcase } from './contract'
import { createGltfCharacter3D } from '@wevu/pixijs/studio/character'

const tau = Math.PI * 2
const radius = 109
const ink = '#10192f'
const teal = '#7ee6cf'
const amber = '#ffcc80'
const ice = '#daffff'
const actions = ['巡游', '挥灯', '展翼']

/** 四分之一圈为一个根运动周期。局部 +X 朝前，+Y 向上，双臂和双腿沿 Z 分开。 */
function courier() {
  const nodes = [
    { children: [1] },
    { translation: [0, 52, 0], children: [2, 3, 6, 9, 12] },
    { translation: [4, 37, 0] },
    { translation: [0, 20, -14], children: [4] },
    { translation: [0, -21, 0], children: [5] },
    { translation: [0, -19, 0] },
    { translation: [0, 20, 14], children: [7] },
    { translation: [0, -21, 0], children: [8] },
    { translation: [0, -19, 0] },
    { translation: [0, 0, -9], children: [10] },
    { translation: [0, -25, 0], children: [11] },
    { translation: [0, -24, 0] },
    { translation: [0, 0, 9], children: [13] },
    { translation: [0, -25, 0], children: [14] },
    { translation: [0, -24, 0] },
  ]
  const values: number[] = []
  const accessors: { bufferView: number, byteOffset: number, type: string, count: number, componentType: number }[] = []
  function add(width: number, frames: number[][]) {
    const type = width === 1 ? 'SCALAR' : `VEC${width}`
    const index = accessors.push({ bufferView: 0, byteOffset: values.length * 4, componentType: 5126, type, count: frames.length }) - 1
    for (const frame of frames) {
      values.push(...frame)
    }
    return index
  }
  const input = add(1, Array.from({ length: 17 }, (_, i) => [i / 8]))
  function clip(name: string) {
    const channels: { sampler: number, target: { node: number, path: string } }[] = []
    const samplers: { input: number, output: number }[] = []
    function track(node: number, path: string, frame: (phase: number) => number[]) {
      const output = add(path === 'rotation' ? 4 : 3, Array.from({ length: 17 }, (_, i) => frame(i * tau / 16)))
      channels.push({ sampler: samplers.length, target: { node, path } })
      samplers.push({ input, output })
    }
    return { spec: { name, channels, samplers }, track }
  }
  function swing(angle: number) {
    return [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)]
  }
  const walk = clip('walk')
  walk.track(0, 'translation', t => [radius * Math.sin(t / 4), 0, radius * (Math.cos(t / 4) - 1)])
  walk.track(0, 'rotation', t => [0, Math.sin(t / 8), 0, Math.cos(t / 8)])
  walk.track(1, 'translation', t => [0, 51 + 3 * Math.cos(4 * t), 0])
  walk.track(2, 'scale', t => [1, 1 - 0.05 * Math.cos(4 * t), 1])
  const wave = clip('wave')
  const wings = clip('wings')
  for (const side of [-1, 1]) {
    const arm = side < 0 ? 3 : 6
    const leg = side < 0 ? 9 : 12
    walk.track(leg, 'rotation', t => swing(0.21 + side * 0.54 * Math.sin(2 * t)))
    walk.track(leg + 1, 'rotation', t => swing(-0.34 - 0.37 * side * Math.cos(2 * t)))
    walk.track(arm, 'rotation', t => swing(-0.15 - side * 0.58 * Math.sin(2 * t)))
    walk.track(arm + 1, 'rotation', () => swing(0.53))
    wave.track(arm, 'rotation', t => swing(1.88 + 0.22 * Math.sin(t)))
    wave.track(arm + 1, 'rotation', t => swing(0.65 + 0.56 * Math.cos(3 * t)))
    wings.track(arm, 'rotation', t => swing(side * (1.76 + 0.35 * Math.sin(2 * t))))
    wings.track(arm + 1, 'rotation', t => swing(side * 0.38 * Math.cos(2 * t)))
  }
  const bytes = new Float32Array(values).buffer
  return createGltfCharacter3D({
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes,
    buffers: [{ uri: 'courier.bin', byteLength: bytes.byteLength }],
    bufferViews: [{ buffer: 0, byteLength: bytes.byteLength }],
    accessors,
    animations: [walk.spec, wave.spec, wings.spec],
  }, { resolveBuffer: () => bytes })
}

export const character: Showcase = {
  title: '环轨信使',
  kind: '2d',
  actions,
  create(canvas) {
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D
    const rig = courier()
    const walk: CharacterLayer3D = { clip: 'walk', time: 0, inPlace: true }
    const wave: CharacterLayer3D = { clip: 'wave', time: 0, mode: 'additive', mask: { 6: 1, 7: 0.85 } }
    const wings: CharacterLayer3D = { clip: 'wings', time: 0, mask: { 3: 1, 4: 1, 6: 1, 7: 1 } }
    const poses = [[walk], [walk, wave], [walk, wings]]
    const x = new Float32Array(rig.nodes.length)
    const y = new Float32Array(rig.nodes.length)
    const trail = new Float32Array(128)
    for (let i = 0; i < 64; i++) {
      walk.time = i / 8
      const p = rig.rootMotion(walk).translation
      trail[i * 2] = 192 + p[0]!
      trail[i * 2 + 1] = 201 + (p[2]! + radius) * 0.37
    }
    function disc(cx: number, cy: number, r: number, color: string) {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, tau)
      ctx.fill()
    }
    function line(ax: number, ay: number, bx: number, by: number, width: number, color: string) {
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.beginPath()
      ctx.moveTo(ax, ay)
      ctx.lineTo(bx, by)
      ctx.stroke()
    }
    function station(time: number) {
      ctx.fillStyle = ink
      ctx.fillRect(0, 0, 384, 288)
      for (let i = 0; i < 55; i++) {
        disc(7 + (i * 89) % 374, 10 + (i * 53) % 142, i % 9 ? 0.9 : 1.7, i % 9 ? '#52708a' : ice)
      }
      disc(316, 47, 25, '#283958')
      disc(310, 42, 20, '#486581')
      line(279, 59, 353, 35, 3, '#839cb0')
      ctx.save()
      ctx.translate(192, 201)
      ctx.scale(1, 0.37)
      disc(0, 0, 177, '#203454')
      disc(0, 0, 168, '#172841')
      disc(0, 0, 132, '#295574')
      disc(0, 0, 129, '#132238')
      disc(0, 0, 89, '#295574')
      disc(0, 0, 86, '#203454')
      for (let i = 0; i < 32; i++) {
        const u = Math.cos(i * tau / 32)
        const v = Math.sin(i * tau / 32)
        line(138 * u, 138 * v, 163 * u, 163 * v, 3, i % 4 ? '#325373' : teal)
      }
      disc(0, 0, 41, '#15263e')
      disc(0, 0, 25, '#376377')
      disc(0, 0, 15, teal)
      ctx.restore()
      const head = Math.floor(time * 8) % 64
      for (let i = 0; i < 64; i++) {
        const j = ((head + 64 - i) % 64) * 2
        disc(trail[j]!, trail[j + 1]!, i < 14 ? 4 - i * 0.16 : 1.6, i < 14 ? amber : '#47778b')
      }
    }
    function limb(base: number, color: string, light: boolean) {
      for (let i = base; i < base + 2; i++) {
        line(x[i]!, y[i]!, x[i + 1]!, y[i + 1]!, 15, ink)
        line(x[i]!, y[i]!, x[i + 1]!, y[i + 1]!, 10, color)
        disc(x[i]!, y[i]!, 6, ink)
        disc(x[i]!, y[i]!, 3.5, ice)
      }
      const u = x[base + 2]!
      const v = y[base + 2]!
      disc(u, v, 8, ink)
      if (light) {
        disc(u, v, 16, 'rgba(255,204,128,0.23)')
      }
      disc(u, v, 6, light ? amber : color)
      if (light) {
        disc(u, v, 3, '#fff8ce')
      }
    }
    return {
      render(time, action) {
        walk.time = wave.time = wings.time = time
        const nodes = rig.sample(poses[action]!)
        const { translation, rotation } = rig.rootMotion(walk)
        const c = 1 - 2 * rotation[1]! ** 2
        const s = 2 * rotation[1]! * rotation[3]!
        const px = 192 + translation[0]!
        const py = 201 + (translation[2]! + radius) * 0.37
        for (let i = 0; i < nodes.length; i++) {
          const m = nodes[i]!.worldMatrix
          x[i] = px + m[12]! * c + m[14]! * s
          y[i] = py - m[13]! + (m[14]! * c - m[12]! * s) * 0.37
        }
        ctx.save()
        ctx.lineCap = 'round'
        station(time)
        line(px - 17, py, px + 17, py, 10, '#081529')
        const near = c > 0 ? 6 : 3
        const far = 9 - near
        limb(far + 6, '#387998', false)
        limb(far, '#387998', action === 2 || (action === 1 && far === 6))
        limb(near + 6, teal, false)
        line(x[1]!, y[1]!, x[2]!, y[2]!, 34, ink)
        line(x[1]!, y[1]!, x[2]!, y[2]!, 28, '#439ca6')
        disc(x[1]!, y[1]! - 8, 9, ink)
        disc(x[1]!, y[1]! - 8, 5, amber)
        limb(near, ice, action === 2 || (action === 1 && near === 6))
        const u = x[2]!
        const v = y[2]!
        disc(u, v, 24, ink)
        disc(u, v, 21 * nodes[2]!.scale[1]!, ice)
        line(u + 8 * c - 6, v, u + 8 * c + 6, v, 19, ink)
        disc(u + 9 * c - 5, v, 3, teal)
        disc(u + 9 * c + 5, v, 3, teal)
        line(u - 9, v - 16, u - 13, v - 28, 3, ice)
        disc(u - 13, v - 28, 4, amber)
        ctx.restore()
        const angle = (Math.atan2(s, c) * 360 / tau + 360) % 360
        return `${actions[action]} · ${poses[action]!.length} 层 · 航向 ${Math.round(angle) % 360}°`
      },
      dispose() {
        ctx.clearRect(0, 0, 384, 288)
      },
    }
  },
}
