import type { CanvasTarget } from '@wevu/pixijs'
import type { Bridge } from './game'
import { createWeappOffscreenCanvas } from '@wevu/pixijs'
import { canvasHeight, height, knobX, knobY, rail } from './rails'
import { drawValley } from './valley'

export const width = 340
const ink = '#153e40'
const paper = '#fff4d8'
const red = '#e45b38'
const teal = '#16867e'
const gold = '#ffcb58'
const tau = Math.PI * 2

export function createPainter(canvas: CanvasTarget) {
  const context = canvas.getContext('2d') as CanvasRenderingContext2D | null
  if (!context) {
    throw new Error('无法创建 2D 画布')
  }
  const c = context
  let game: Bridge | undefined
  let best = 0
  let paused = false
  let native = false
  let clock = 0
  let elapsed = 0
  let frames = 0
  let fps = 0
  let minText = 12

  // 山谷与物理状态无关，只缓存控制台上方的插画。
  const valley = createWeappOffscreenCanvas({ width: width * 2, height: height * 2 })
  const layer = valley?.getContext('2d') as CanvasRenderingContext2D | undefined
  if (layer) {
    layer.scale(2, 2)
    drawValley(layer)
  }

  function box(x: number, y: number, w: number, h: number, r: number, color: string) {
    c.beginPath()
    c.moveTo(x + r, y)
    c.arcTo(x + w, y, x + w, y + h, r)
    c.arcTo(x + w, y + h, x, y + h, r)
    c.arcTo(x, y + h, x, y, r)
    c.arcTo(x, y, x + w, y, r)
    c.closePath()
    c.fillStyle = color
    c.fill()
  }

  function dot(x: number, y: number, r: number, color: string) {
    c.beginPath()
    c.arc(x, y, r, 0, tau)
    c.fillStyle = color
    c.fill()
  }

  function line(x: number, y: number, u: number, v: number, size: number, color: string) {
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(u, v)
    c.strokeStyle = color
    c.lineWidth = size
    c.stroke()
  }

  function text(value: string, x: number, y: number, size: number, color = ink, limit = 320) {
    c.fillStyle = color
    c.font = `bold ${Math.max(size, minText)}px sans-serif`
    c.fillText(value, x, y, limit)
  }

  function star(x: number, y: number, r: number) {
    c.beginPath()
    for (let i = 0; i < 10; i++) {
      const a = i * Math.PI / 5
      const d = i % 2 ? r * 0.51 : r
      c.lineTo(x + d * Math.sin(a), y - d * Math.cos(a))
    }
    c.closePath()
    c.strokeStyle = '#ab571d'
    c.lineWidth = 3
    c.stroke()
    c.fillStyle = gold
    c.fill()
    dot(x - 1.5, y - 1.5, 1.6, '#fffbe5')
  }

  function bridge(g: Bridge) {
    if (g.phase === 'setup') {
      for (let x = 61; x < 280; x += 12) {
        line(x, 326, x + 5, 326, 2, '#fff4d8')
      }
    }
    // 两边的缆绳托住横梁，彩色轮毂和下方的绞盘一一对应。
    c.beginPath()
    c.moveTo(-5, 119)
    c.quadraticCurveTo(77, 157, 150, 159)
    c.lineTo(190, 159)
    c.quadraticCurveTo(263, 157, 345, 119)
    c.strokeStyle = ink
    c.lineWidth = 2.5
    c.stroke()
    box(130, 153, 80, 11, 4, ink)
    box(133, 155, 74, 4, 2, '#c78a53')
    for (let i = 0; i < g.tips.length; i++) {
      const tip = g.tips[i]!
      const x = i === 0 ? 150 : 190
      const color = i === 0 ? red : teal
      line(x, 166, tip.x, tip.y, 4, ink)
      line(x, 166, tip.x, tip.y, 1.5, '#f4c680')
      dot(x, 166, 11, ink)
      dot(x, 166, 8.5, color)
      const a = g.settings[i]! * tau * 2
      const dx = Math.cos(a) * 6
      const dy = Math.sin(a) * 6
      line(x - dx, 166 - dy, x + dx, 166 + dy, 2, paper)
      dot(x, 166, 3.5, ink)
      dot(x, 166, 1.6, gold)
    }
    for (const deck of g.decks) {
      c.save()
      c.translate(deck.x, deck.y)
      c.rotate(deck.angle)
      const w = deck.width
      const h = deck.height
      const left = -w / 2
      const top = -h / 2
      box(left, top, w, h, 2, ink)
      const step = (w - 2) / 7
      for (let i = 0; i < 7; i++) {
        const x = left + 1.5 + step * i
        box(x, top + 1, step - 1, h - 3, 1, i % 2 ? '#c86f36' : '#de8d47')
        line(x + 1, top + 2, x + step - 2, top + 2, 2, '#ffd78b')
        line(x + 3, 1, x + step - 5, 1, 1, '#9e522d')
      }
      c.restore()
    }
    for (let i = 0; i < g.tips.length; i++) {
      const tip = g.tips[i]!
      const hinge = i === 0 ? 56 : 284
      dot(hinge, 326, 7, ink)
      dot(hinge, 326, 4.5, gold)
      dot(hinge, 326, 2, ink)
      dot(tip.x, tip.y, 5.5, ink)
      dot(tip.x, tip.y, 3.5, i === 0 ? red : teal)
    }
  }

  function delivery(g: Bridge) {
    line(319, 319, 319, 272, 3, ink)
    dot(319, 271, 3.5, gold)
    c.beginPath()
    c.moveTo(319, 275)
    c.lineTo(290, 282 + Math.sin(clock * 4) * 2)
    c.lineTo(319, 291)
    c.closePath()
    c.fillStyle = red
    c.fill()
    dot(310, 283, 3, paper)
    for (const s of g.stars) {
      if (!s.taken) {
        star(s.x, s.y, 9 + Math.sin(clock * 4 + s.x) * 0.7)
      }
    }
    // 外轮跟着刚体旋转，驾驶舱始终保持正向。
    c.save()
    c.translate(g.ball.x, g.ball.y)
    const zoom = Math.max(1, minText / 13)
    c.scale(zoom, zoom)
    dot(0, 0, 11.5, ink)
    dot(0, 0, 9.5, gold)
    c.save()
    c.rotate(g.ball.angle)
    for (let i = 0; i < 6; i++) {
      dot(0, 9, 1.3, '#a04e28')
      c.rotate(tau / 6)
    }
    c.restore()
    box(-9, -16, 14, 9, 2, ink)
    box(-7.5, -14.5, 11, 6, 1, '#e99548')
    c.fillStyle = paper
    c.fillRect(-3.5, -14.5, 3, 5)
    box(-7, -5, 16, 10, 5, ink)
    dot(-1, -0.5, 1.6, paper)
    dot(5, -0.5, 1.6, paper)
    dot(-6, 4, 1.8, red)
    c.restore()
  }

  function hud(g: Bridge) {
    text('云谷吊桥', 67, 27, 23)
    text(`第 ${g.level} / 3 关`, 67, 53, 14, '#336962')
    star(189, 27, 9)
    text(`${g.score}`, 236, 27, 23, ink, 65)
    text(`最佳 ${best}`, 223, 53, 14, '#336962', 108)
    dot(309, 34, 19, ink)
    box(302, 26, 5, 16, 2, paper)
    box(311, 26, 5, 16, 2, paper)
    box(38, 77, 264, 32, 16, ink)
    const aligned = g.tips.every(tip => Math.abs(tip.y - 326) < 4)
    const hint = aligned ? '桥面已接平，可以出发' : g.level === 1 ? '调节左右索，抬桥到虚线' : '左右调索，让桥面贴齐虚线'
    text(g.phase === 'rolling' ? `送到红旗处 · 还剩 ${g.remaining} 秒` : hint, 170, 93, 16, paper)
  }

  function button(label: string, x: number, y: number, h: number) {
    const w = width - 2 * x
    box(x, y + 3, w, h - 3, 18, '#923f2e')
    box(x, y, w, h - 4, 18, red)
    text(label, 170, y + h / 2 - 1, 18, '#ffffff')
  }

  function overlay(g: Bridge) {
    const failed = g.phase === 'failed'
    const won = g.phase === 'won'
    const title = paused ? '暂停运送' : failed ? '未能送达' : won ? '全程送达' : '送达成功'
    const action = paused ? '继续' : failed ? '重试本关' : won ? '再来一局' : '下一关'
    c.fillStyle = 'rgba(8, 41, 43, 0.65)'
    c.fillRect(0, 0, width, height)
    box(30, 195, 280, paused ? 238 : 205, 22, ink)
    box(30, 190, 280, paused ? 238 : 205, 22, paper)
    text(title, 170, 228, 26)
    text(`第 ${g.level} 关    得分 ${g.score}    最佳 ${best}`, 170, 264, 15, ink, 248)
    const detail = paused ? `${g.backend.toUpperCase()}  ·  ${fps} FPS` : failed ? g.reason : won ? '三座吊桥全部通过' : `收集 ${g.stars.filter(s => s.taken).length} 颗星 · 下一关货物更重`
    text(detail, 170, 294, 14, failed && !paused ? '#a13b22' : '#336962', 250)
    button(action, 70, 325, 50)
    if (paused) {
      text('重试本关', 170, 401, 16)
    }
  }

  function drawRails(g: Bridge) {
    for (let i = 0; i < 2; i++) {
      const value = g.settings[i]!
      const x = knobX(value)
      const y = knobY(i)
      const color = i ? '#58d4bd' : '#ff835d'
      text(`${i ? '右索' : '左索'} ${Math.round(value * 100)}%`, 45, y, 14, paper, 80)
      line(rail.left, y, rail.right, y, 8, '#416c69')
      line(rail.left, y, x, y, 8, color)
      for (let n = 0; n <= 10; n++) {
        dot(rail.left + (rail.right - rail.left) * n / 10, y, 1.4, paper)
      }
      dot(x, y, rail.radius, paper)
      dot(x, y, 14, color)
      for (let dx = -4; dx <= 4; dx += 4) {
        line(x + dx, y - 4, x + dx, y + 4, 2, ink)
      }
    }
  }
  function render() {
    const logicalHeight = native ? height : canvasHeight
    const scale = Math.min(canvas.width / width, canvas.height / logicalHeight)
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.fillStyle = ink
    c.fillRect(0, 0, canvas.width, canvas.height)
    c.setTransform(scale, 0, 0, scale, (canvas.width - width * scale) / 2, 0)
    c.save()
    c.beginPath()
    c.rect(0, 0, width, logicalHeight)
    c.clip()
    if (valley && layer) {
      c.drawImage(valley as unknown as CanvasImageSource, 0, 0, width, height)
    }
    else {
      c.save()
      drawValley(c)
      c.restore()
    }
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.lineJoin = 'round'
    c.lineCap = 'round'
    const g = game
    if (g) {
      bridge(g)
      delivery(g)
      hud(g)
      if (!native) {
        drawRails(g)
      }
      if (paused || (g.phase !== 'setup' && g.phase !== 'rolling')) {
        overlay(g)
      }
    }
    else {
      text('正在架桥…', 170, 90, 18, ink)
    }
    c.restore()
  }

  return {
    render,
    resize(w: number, h: number, dpr: number) {
      minText = Math.min(16, 12 / Math.min(w / width, h / height))
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    },
    update(value: Bridge, record: number, frozen: boolean, useNative: boolean, seconds = 0) {
      native = useNative
      game = value
      best = record
      paused = frozen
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
    },
  }
}
