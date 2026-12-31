import type { CanvasTarget } from '@wevu/pixijs'
import type { createOrchard } from './game'
import { createWeappOffscreenCanvas } from '@wevu/pixijs'
import { drawFruit } from './art'
import { names, radii } from './game'

export type Orchard = Awaited<ReturnType<typeof createOrchard>>
const ink = '#20483c'
const paper = '#fff5da'
const red = '#cc4833'
export const top = 78
export const width = 340
export const height = 642

export function createPainter(canvas: CanvasTarget) {
  const context = canvas.getContext('2d') as CanvasRenderingContext2D | null
  if (!context) {
    throw new Error('无法创建 2D 画布')
  }
  const c = context
  let game: Orchard | undefined
  let best = 0
  let paused = false
  let clock = 0
  let elapsed = 0
  let frames = 0
  let fps = 0
  let dragging = false
  const atlas = createWeappOffscreenCanvas({ width: 600, height: 600 })
  const sheet = atlas?.getContext('2d') as CanvasRenderingContext2D | undefined
  if (sheet) {
    for (let i = 0; i < radii.length; i++) {
      drawFruit(sheet, i, (i % 3) * 200 + 100, Math.floor(i / 3) * 200 + 100, 74, 0)
    }
  }
  function fruit(level: number, x: number, y: number, r: number, angle = 0) {
    if (!sheet || !atlas) {
      drawFruit(c, level, x, y, r, angle)
      return
    }
    c.save()
    c.translate(x, y)
    c.rotate(angle)
    const size = 200 * r / 74
    c.drawImage(atlas as unknown as CanvasImageSource, (level % 3) * 200, Math.floor(level / 3) * 200, 200, 200, -size / 2, -size / 2, size, size)
    c.restore()
  }
  function box(x: number, y: number, w: number, h: number, radius: number, fill: string, line = '') {
    c.beginPath()
    c.moveTo(x + radius, y)
    c.arcTo(x + w, y, x + w, y + h, radius)
    c.arcTo(x + w, y + h, x, y + h, radius)
    c.arcTo(x, y + h, x, y, radius)
    c.arcTo(x, y, x + w, y, radius)
    c.closePath()
    c.fillStyle = fill
    c.fill()
    if (line) {
      c.lineWidth = 2
      c.strokeStyle = line
      c.stroke()
    }
  }
  function disc(x: number, y: number, r: number, color: string) {
    c.beginPath()
    c.arc(x, y, r, 0, Math.PI * 2)
    c.fillStyle = color
    c.fill()
  }
  function text(value: string, x: number, y: number, size: number, color = ink, weight = 700) {
    c.font = `${weight} ${size}px sans-serif`
    c.fillStyle = color
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(value, x, y)
  }
  function cloud(x: number, y: number, s: number) {
    disc(x, y, 13 * s, '#fffdf0')
    disc(x + 19 * s, y - 7 * s, 19 * s, '#fffdf0')
    disc(x + 42 * s, y, 13 * s, '#fffdf0')
    box(x - 5 * s, y, 50 * s, 13 * s, 5 * s, '#fffdf0')
  }
  function landscape() {
    box(5, 0, 330, 473, 19, '#d7f1ea', ink)
    c.save()
    c.clip()
    const sky = c.createLinearGradient(0, 0, 0, 445)
    sky.addColorStop(0, '#bde8e6')
    sky.addColorStop(0.76, '#fff6d7')
    c.fillStyle = sky
    c.fillRect(4, 0, 332, 475)
    cloud(35, 145, 0.83)
    cloud(246, 216, 1.18)
    cloud(86, 295, 0.55)
    disc(292, 135, 23, '#ffdd89')
    disc(25, 545, 221, '#bfdf9c')
    disc(312, 540, 240, '#a4d299')
    disc(96, 612, 245, '#83be89')
    for (let i = 0; i < 24; i++) {
      const x = 15 + (i * 73) % 310
      const y = 387 + (i * 31) % 70
      disc(x, y, 2, i % 2 ? '#ffe997' : '#fff8d6')
    }
    c.restore()
    box(3, 74, 9, 393, 4, '#e5a867', '#835937')
    box(328, 74, 9, 393, 4, '#e5a867', '#835937')
    box(2, 466, 336, 12, 5, '#e5a867', '#835937')
    for (const x of [7, 333]) {
      for (const y of [92, 262, 457]) {
        disc(x, y, 1.6, '#956337')
      }
    }
  }
  function board(g: Orchard) {
    c.save()
    c.translate(0, top)
    landscape()
    // 投递口随瞄准位置移动，开口与刚体出生点同轴。
    box(3, -5, 334, 22, 10, '#387b61', ink)
    box(19, 2, 302, 8, 4, '#183f34')
    const slot = Math.max(35, Math.min(305, g.aim))
    box(slot - 28, -9, 56, 23, 7, '#e65d42', '#92392a')
    box(slot - 10, -4, 20, 13, 2, paper)
    c.strokeStyle = red
    c.lineWidth = 1.4
    c.beginPath()
    c.moveTo(slot - 10, -4)
    c.lineTo(slot, 4)
    c.lineTo(slot + 10, -4)
    c.stroke()
    const warning = g.danger > 0
    c.fillStyle = warning ? '#dc3e26' : '#be7358'
    for (let x = 13; x < 325; x += 12) {
      c.fillRect(x, 87, 7, warning ? 3 : 1.5)
    }
    if (warning) {
      box(94, 71, 152, 30, 15, red)
      text('快满了，赶快合成！', 170, 85, 13, '#fff')
      c.fillStyle = '#ffda74'
      c.fillRect(110, 95, 120 * g.danger, 2)
    }
    else {
      box(17, 77, 99, 20, 6, '#fff4dc')
      text('越线 2 秒满箱', 66, 87, 12, '#a33b27')
    }
    if (!g.over && !paused && g.ready) {
      const r = radii[g.current]!
      let landing = 466 - r
      for (const f of g.fruits) {
        const dx = g.aim - f.body.x
        const d = radii[f.level]! + r
        if (Math.abs(dx) < d) {
          landing = Math.min(landing, f.body.y - Math.sqrt(d * d - dx * dx))
        }
      }
      for (let y = 45 + r; y < landing - 4; y += 11) {
        disc(g.aim, y, dragging ? 2.3 : 1.65, dragging ? '#236554' : '#74a895')
      }
      if (landing > 85) {
        c.globalAlpha = 0.2
        disc(g.aim, landing, r, ink)
        c.globalAlpha = 1
      }
      fruit(g.current, g.aim, 42 + (dragging ? 0 : Math.sin(clock * 3) * 2), r * (dragging ? 1.09 : 1))
    }
    for (const f of g.fruits) {
      fruit(f.level, f.body.x, f.body.y, radii[f.level]!, f.body.angle)
    }
    for (const fx of g.effects) {
      const p = fx.age / 0.65
      c.globalAlpha = Math.max(0, 1 - p * p)
      for (let i = 0; i < 9; i++) {
        const a = i * 2 * Math.PI / 9
        const r = radii[fx.level]! + p * 35
        disc(fx.x + Math.cos(a) * r, fx.y + Math.sin(a) * r, 3 * (1 - p), i % 2 ? '#fff' : '#ffbd21')
      }
      text(`+${fx.points}`, fx.x, fx.y - 32 - 32 * p, 21, '#fff')
      text(`+${fx.points}`, fx.x, fx.y - 34 - 32 * p, 21, ink)
      c.globalAlpha = 1
    }
    c.restore()
  }
  function render() {
    const scale = Math.min(canvas.width / width, canvas.height / height)
    c.setTransform(scale, 0, 0, scale, (canvas.width - width * scale) / 2, 0)
    c.fillStyle = paper
    c.fillRect(0, 0, width, height)
    const g = game
    if (!g) {
      text('正在打开果箱…', 170, 310, 16)
      return
    }
    text('本局得分', 45, 19, 12)
    text(String(g.score), 45, 46, g.score > 9999 ? 21 : 28)
    text('最高纪录', 135, 19, 12, '#80623b')
    text(String(best), 135, 46, 22, '#a16426')
    box(190, 9, 91, 50, 9, '#fffdf3', '#d7be89')
    text('下个', 214, 25, 11, '#80623b')
    text(names[g.next]!, 214, 42, 13)
    fruit(g.next, 255, 34, 16)
    disc(313, 34, 20, ink)
    for (const x of [306, 316]) {
      box(x, 26, 4, 16, 2, paper)
    }
    board(g)
    for (let i = 0; i < 17; i++) {
      c.fillStyle = i % 2 ? '#dc6947' : '#549479'
      c.save()
      c.translate(i * 20 + 8, 565)
      c.transform(1, 0, -0.4, 1, 0, 0)
      c.fillRect(0, 0, 9, 4)
      c.restore()
    }
    for (let i = 0; i < radii.length; i++) {
      const x = 18 + 38 * i
      fruit(i, x, 591, 10 + i * 0.53)
      if (i < radii.length - 1) {
        text('›', x + 19, 591, 15, '#988563')
      }
    }
    text('左右拖动，松手投果 · 相同水果碰出下一级', 170, 623, 14)
    if (paused || g.over) {
      box(5, top, 330, 478, 18, 'rgba(20,56,43,.56)')
      box(39, 191, 262, 230, 19, paper, ink)
      fruit(g.over ? 8 : g.current, 170, 196, 33)
      text(g.over ? '果箱装满啦' : '投递暂停', 170, 255, 25)
      text(`本局 ${g.score} 分  ·  最高 ${best} 分`, 170, 290, 15)
      box(68, 318, 204, 48, 24, ink)
      text(g.over ? '再来一局' : '继续投递', 170, 342, 17, paper)
      text(`${g.backend === 'wasm' ? 'WASM' : 'TS'} · ${g.fruits.length} 颗 · ${fps ? `${fps} FPS` : '采样中'}`, 170, 440, 12, '#fff')
      text(g.over ? '相同水果相碰就能合成' : '重新开始', 170, 392, 14, g.over ? ink : red)
    }
  }
  return {
    render,
    resize(w: number, h: number, ratio: number) {
      canvas.width = Math.round(w * ratio)
      canvas.height = Math.round(h * ratio)
    },
    update(value: Orchard, record: number, frozen: boolean, aiming: boolean, seconds = 0) {
      game = value
      best = record
      paused = frozen
      dragging = aiming
      clock += seconds
      if (seconds > 0) {
        elapsed += seconds
        frames++
        if (elapsed >= 1) {
          fps = Math.round(frames / elapsed)
          elapsed = frames = 0
        }
      }
    },
  }
}
