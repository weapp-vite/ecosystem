import type { CanvasTarget } from '@wevu/pixijs'
import type { createRelay } from './game'
import { createWeappOffscreenCanvas } from '@wevu/pixijs'

export type Relay = Awaited<ReturnType<typeof createRelay>>
export const width = 340
export const height = 640
const night = '#090e2a'
const ice = '#69f6ff'
const gold = '#ffda75'
const muted = '#b5bde9'
const colors = ['#ff647c', '#ffbf48', '#43eab5', '#42ceff', '#b28aff']
const edges = ['#b32e62', '#cb6c2c', '#128c88', '#326bd4', '#7146c7']
const tau = Math.PI * 2

export function createPainter(canvas: CanvasTarget) {
  const context = canvas.getContext('2d') as CanvasRenderingContext2D | null
  if (!context) {
    throw new Error('无法创建 2D 画布')
  }
  let c = context
  let minText = 12
  let game: Relay | undefined
  let best = 0
  let paused = false
  let clock = 0
  let frames = 0
  let elapsed = 0
  let fps = 0
  const trail = Array.from({ length: 14 }, () => ({ x: 0, y: 0, time: 0 }))
  let head = 0
  let count = 0

  function box(x: number, y: number, w: number, h: number, r: number, fill: string) {
    c.beginPath()
    c.moveTo(x + r, y)
    c.arcTo(x + w, y, x + w, y + h, r)
    c.arcTo(x + w, y + h, x, y + h, r)
    c.arcTo(x, y + h, x, y, r)
    c.arcTo(x, y, x + w, y, r)
    c.closePath()
    c.fillStyle = fill
    c.fill()
  }
  function disc(x: number, y: number, radius: number, fill: string | CanvasGradient) {
    c.beginPath()
    c.arc(x, y, radius, 0, tau)
    c.fillStyle = fill
    c.fill()
  }
  function text(value: string, x: number, y: number, size: number, color = '#ffffff') {
    c.fillStyle = color
    c.font = `bold ${Math.max(size, minText)}px sans-serif`
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(value, x, y)
  }
  function star(x: number, y: number, r: number, color: string) {
    c.beginPath()
    for (let i = 0; i < 8; i++) {
      const a = tau * i / 8
      const d = i % 2 ? r * 0.26 : r
      c.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d)
    }
    c.closePath()
    c.fillStyle = color
    c.fill()
  }
  function ring(front: boolean) {
    c.save()
    c.scale(1, 0.23)
    c.beginPath()
    c.arc(0, 0, 111, front ? 0 : Math.PI, front ? Math.PI : tau)
    c.strokeStyle = front ? '#484082' : '#343064'
    c.lineWidth = 12
    c.stroke()
    c.beginPath()
    c.arc(0, 0, 125, front ? 0 : Math.PI, front ? Math.PI : tau)
    c.strokeStyle = '#66559e'
    c.lineWidth = 2
    c.stroke()
    c.restore()
  }
  function sky() {
    const gradient = c.createLinearGradient(0, 84, 0, 590)
    gradient.addColorStop(0, '#171a46')
    gradient.addColorStop(0.55, '#20194c')
    gradient.addColorStop(1, night)
    c.fillStyle = gradient
    c.fillRect(10, 84, 320, 506)
    c.fillStyle = '#717ab5'
    for (let i = 1; i <= 94; i++) {
      const size = i % 4 ? 1 : 1.6
      c.fillRect(14 + (i * 173) % 311, 91 + (i * i * 17) % 487, size, size)
    }
    c.save()
    c.translate(170, 357)
    c.rotate(-0.37)
    ring(false)
    const planet = c.createLinearGradient(-36, -65, 20, 69)
    planet.addColorStop(0, '#504795')
    planet.addColorStop(0.25, '#343278')
    planet.addColorStop(1, '#15153d')
    disc(0, 0, 69, planet)
    c.save()
    c.clip()
    c.fillStyle = 'rgba(126,133,241,.09)'
    c.fillRect(-70, -39, 140, 9)
    c.fillRect(-70, -26, 140, 3)
    c.fillRect(-70, 6, 140, 13)
    c.restore()
    ring(true)
    c.restore()
    for (let i = 0; i < 9; i++) {
      c.globalAlpha = 0.63 + 0.28 * Math.sin(clock * 2 + i * 4)
      star(26 + (i * 89) % 290, 269 + (i * 73) % 264, 3 + i % 3, muted)
    }
    c.globalAlpha = 1
    box(8, 81, 324, 3, 1.5, '#6468b4')
    for (const x of [7, 330]) {
      box(x, 82, 3, 484, 1.5, '#383f7e')
      for (let y = 100; y < 565; y += 112) {
        box(x, y, 3, 22, 1.5, y > 500 ? colors[0]! : '#858ef3')
      }
    }
  }
  function hud(g: Relay) {
    text('得分', 49, 17, 12, muted)
    text(`${g.score}`, 49, 47, g.score > 9999 ? 22 : 29)
    text('最高分', 135, 17, 12, gold)
    text(`${best}`, 135, 47, best > 99999 ? 19 : 22, gold)
    box(182, 13, 1, 46, 0, '#414878')
    text(`第 ${g.level} / 3 关`, 235, 20, 14, ice)
    for (let i = 0; i < 3; i++) {
      const x = 215 + i * 20
      disc(x, 47, 7, i < g.lives ? colors[0]! : '#383858')
      if (i < g.lives) {
        disc(x - 2, 45, 2.2, '#ffe3d9')
      }
    }
    disc(310, 36, 20, '#394581')
    disc(310, 35, 18, '#222953')
    box(303, 27, 4.5, 16, 2, '#ffffff')
    box(312.5, 27, 4.5, 16, 2, '#ffffff')
  }
  function tile(x: number, y: number, color: number, hp: number) {
    box(x - 20, y - 9, 40, 18, 5, edges[color]!)
    box(x - 20, y - 9, 40, 15, 5, colors[color]!)
    box(x - 18, y - 8, 36, 6, 3, 'rgba(255,255,255,.23)')
    box(x - 15, y - 7, 11, 2, 1, 'rgba(255,255,255,.75)')
    if (hp > 1) {
      star(x, y - 1, 7, edges[color]!)
      star(x, y - 1, 4, '#ffffff')
    }
  }
  // 两排图集分别对应普通砖和双击砖；不支持离屏画布时使用同一绘制函数。
  const atlas = createWeappOffscreenCanvas({ width: 440, height: 88 })
  const sheet = atlas?.getContext('2d') as CanvasRenderingContext2D | undefined
  if (sheet) {
    c = sheet
    c.scale(2, 2)
    for (let i = 0; i < colors.length; i++) {
      tile(i * 44 + 22, 11, i, 1)
      tile(i * 44 + 22, 33, i, 2)
    }
    c = context
  }
  function bricks(g: Relay) {
    for (const { x, y, color, hp } of g.bricks) {
      if (sheet && atlas) {
        c.drawImage(atlas as unknown as CanvasImageSource, color * 88 + 4, hp > 1 ? 48 : 4, 80, 36, x - 20, y - 9, 40, 18)
      }
      else {
        tile(x, y, color, hp)
      }
    }
  }
  function ship(x: number) {
    for (const side of [-1, 1]) {
      const engine = x + side * 26
      box(engine - 5, 557, 10, 13 + Math.sin(clock * 18) * 2, 5, '#2762d2')
      box(engine - 2, 558, 4, 9, 2, ice)
    }
    box(x - 40, 547, 80, 14, 7, '#4e65ca')
    box(x - 40, 547, 80, 10, 5, '#d7faff')
    box(x - 33, 547, 66, 3, 1.5, '#ffffff')
    box(x - 15, 549, 30, 13, 6, '#292b70')
    box(x - 11, 550, 22, 8, 4, '#28beef')
    box(x - 8, 551, 16, 3, 1.5, ice)
    for (const side of [-1, 1]) {
      box(x + side * 35 - 5, 547, 10, 13, 5, colors[0]!)
      box(x + side * 35 - 3, 548, 6, 3, 1.5, '#ffd6bf')
    }
  }
  function comet(g: Relay) {
    const { x, y } = g.ball
    for (let i = count; i > 0; i--) {
      const p = trail[(head - i + trail.length) % trail.length]!
      const strength = 1 - (clock - p.time) / 0.15
      if (strength > 0) {
        c.globalAlpha = strength * 0.8
        disc(p.x, p.y, 6 * strength, strength > 0.7 ? '#ffffff' : ice)
      }
    }
    c.globalAlpha = 1
    disc(x, y, 14, 'rgba(78,230,255,.13)')
    disc(x, y, 9, 'rgba(78,230,255,.46)')
    disc(x, y, 7, '#ffffff')
  }
  function hits(g: Relay) {
    for (const { x, y, age, points, color } of g.effects) {
      const t = age / 0.55
      if (t >= 1) {
        continue
      }
      c.globalAlpha = Math.min(1, 2 * (1 - t))
      for (let i = 0; i < 8; i++) {
        const a = i * tau / 8 + x
        const distance = 6 + (i % 2 ? 35 : 22) * t
        disc(x + distance * Math.cos(a), y + distance * Math.sin(a) + 14 * t * t, 2.8 - 2 * t, colors[color]!)
      }
      if (points > 0) {
        const top = y - 9 - 28 * t
        text(`+${points}`, x, top + 1.5, 14, night)
        text(`+${points}`, x, top, 14)
      }
    }
    c.globalAlpha = 1
  }
  function overlay(g: Relay) {
    const clear = g.phase === 'clear'
    const title = paused ? '已暂停' : clear ? '本关完成' : g.phase === 'won' ? '星轨全通' : '游戏结束'
    box(0, 0, width, height, 0, 'rgba(4,6,26,.74)')
    box(37, 206, 266, 238, 23, '#656cc2')
    box(39, 208, 262, 234, 21, '#171d48')
    star(170, 209, 21, gold)
    text(title, 170, 252, 26)
    text(`得分 ${g.score}   ·   最高 ${best}`, 170, 292, 15, muted)
    box(70, 325, 200, 50, 15, '#218fb6')
    box(70, 325, 200, 46, 15, ice)
    text(paused ? '继续游戏' : clear ? '下一关' : '再来一局', 170, 349, 18, night)
    text(paused ? '重新开始' : `第 ${g.level} / 3 关`, 170, 402, 15, paused ? gold : muted)
    if (paused) {
      text(`${g.backend.toUpperCase()}   ·   ${fps ? `${fps} FPS` : '帧率采样中'}`, 170, 469, 12, muted)
    }
  }
  function render() {
    const g = game
    const scale = Math.min(canvas.width / width, canvas.height / height)
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.fillStyle = night
    c.fillRect(0, 0, canvas.width, canvas.height)
    c.setTransform(scale, 0, 0, scale, (canvas.width - width * scale) / 2, 0)
    sky()
    if (!g) {
      text('正在装载弹珠…', 170, 356, 18)
      return
    }
    hud(g)
    bricks(g)
    hits(g)
    ship(g.paddleX)
    if (g.phase !== 'ready' && g.phase !== 'playing') {
      overlay(g)
      return
    }
    comet(g)
    if (paused) {
      overlay(g)
      return
    }
    if (g.phase === 'ready') {
      const label = g.level === 1 && g.lives === 3 ? '星轨弹珠' : `第 ${g.level} 关 · 剩 ${g.lives} 球`
      text(label, 170, 359, 27, '#101032')
      text(label, 170, 356, 27)
      if (g.level > 1) {
        text('星标砖需要击中两次', 170, 400, 15, muted)
      }
      const y = 464 + 3 * Math.sin(clock * 3)
      star(107, y, 6, gold)
      star(233, y, 6, gold)
      text('点击发射', 170, y, 19, gold)
    }
    box(26, 587, 288, 44, 20, '#191f48')
    text('‹', 50, 607, 25, ice)
    text('›', 290, 607, 25, ice)
    if (g.combo > 1) {
      text(`${g.combo} 连击`, 170, 609, 19, gold)
    }
    else {
      text('在这里左右滑动控制飞船', 170, 609, 15, muted)
    }
  }
  return {
    render,
    resize(w: number, h: number, dpr: number) {
      minText = Math.min(16, 12 / Math.min(w / width, h / height))
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    },
    update(value: Relay, record: number, frozen: boolean, seconds = 0) {
      game = value
      best = record
      paused = frozen
      if (value.phase !== 'playing') {
        count = 0
      }
      if (paused || seconds <= 0) {
        return
      }
      clock += seconds
      elapsed += seconds
      frames++
      if (elapsed >= 0.5) {
        fps = Math.round(frames / elapsed)
        frames = elapsed = 0
      }
      if (value.phase === 'playing') {
        const p = trail[head]!
        p.x = value.ball.x
        p.y = value.ball.y
        p.time = clock
        head = (head + 1) % trail.length
        count = Math.min(count + 1, trail.length)
      }
    },
  }
}
