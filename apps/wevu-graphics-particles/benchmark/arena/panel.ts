import type { Fleet, Point } from './match'
import { colors, cooldownTicks, height, width } from './match'

/** 使用同一逻辑坐标绘制权威脉冲、预测位置和移动目标。 */
export function drawArena(ctx: CanvasRenderingContext2D, frame: Fleet | undefined, self: number | undefined, goal: Point | undefined) {
  function disc(x: number, y: number, r: number, fill: string) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = fill
    ctx.fill()
  }
  function ring(x: number, y: number, r: number, tint: string, line = 1) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.lineWidth = line
    ctx.strokeStyle = tint
    ctx.stroke()
  }
  function line(x: number, y: number, u: number, v: number, w: number, c: string) {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(u, v)
    ctx.lineWidth = w
    ctx.strokeStyle = c
    ctx.stroke()
  }
  ctx.fillStyle = '#070f24'
  ctx.fillRect(0, 0, width, height)
  for (let i = 0; i < 80; i++) {
    const x = (i * 47 + i * i * 3) % 360
    const y = (i * 53 + i * i * 11) % 252
    disc(x, y, 0.4 + (i % 4) * 0.2, i % 3 ? '#364c6e' : '#92b3ce')
  }
  disc(180, 126, 77, '#0c1e39')
  ring(180, 126, 78, '#274d69')
  ring(180, 126, 65, '#1e3c5d')
  ring(180, 126, 27, '#284961')
  for (let i = 0; i < 32; i++) {
    const a = (i * Math.PI) / 16
    const c = Math.cos(a)
    const s = Math.sin(a)
    const r = i % 4 ? 71 : 64
    line(180 + c * r, 126 + s * r, 180 + c * 76, 126 + s * 76, 1.5, i % 4 ? '#1f445f' : '#497c92')
  }
  for (const x of [9, 351]) {
    for (const y of [9, 243]) {
      line(x, y, x + (x === 9 ? 18 : -18), y, 2, '#496889')
      line(x, y, x, y + (y === 9 ? 18 : -18), 2, '#496889')
    }
  }
  if (!frame) {
    return
  }
  for (const p of frame.players) {
    const s = p.state
    const color = colors[s.slot]!
    if (p.id === self && goal) {
      line(s.x, s.y, goal.x, goal.y, 1, '#4f9dab')
      ring(goal.x, goal.y, 7, color)
      disc(goal.x, goal.y, 2, color)
    }
    if (p.online && s.pulse) {
      const { x, y } = s.pulse
      const energy = s.hit ? color : '#6e8da8'
      line(s.x, s.y, x, y, 4, energy)
      line(s.x, s.y, x, y, 1, '#f5ffff')
      ring(x, y, 6 + (cooldownTicks - s.cooldown) * 6, energy, 1.5)
    }
  }
  for (const p of frame.players) {
    const { x, y, slot, shield, cooldown } = p.state
    const c = p.online ? colors[slot]! : '#6a7592'
    const dx = x < 180 ? 1 : -1
    const me = p.id === self
    if (shield > 0) {
      ring(x, y, 21 - shield * 0.4, '#fff0cf', 2)
    }
    disc(x, y, 14, '#0b1431')
    ring(x, y, 13, c, 1.3)
    ctx.fillStyle = c
    ctx.beginPath()
    ctx.moveTo(x + dx * 10, y)
    ctx.lineTo(x - dx * 7, y - 8)
    ctx.lineTo(x - dx * 4, y)
    ctx.lineTo(x - dx * 7, y + 8)
    ctx.closePath()
    ctx.fill()
    disc(x, y, 2, '#f5fffe')
    if (me) {
      line(x - 4, y - 19, x, y - 16, 2, '#ffffff')
      line(x, y - 16, x + 4, y - 19, 2, '#ffffff')
      line(x - 10, y + 18, x + 10, y + 18, 2, '#304965')
      line(x - 10, y + 18, x + 10 - (20 * cooldown) / cooldownTicks, y + 18, 2, c)
    }
  }
}
