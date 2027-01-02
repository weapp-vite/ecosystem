import type { Mission } from './scenario'
import { columns, exit, field, rows } from './scenario'

export const tile = 24
export const width = columns * tile
export const height = rows * tile
const px = (n: number) => (n + 0.5) * tile
const tau = Math.PI * 2
/** 通过同一张导航网格裁剪视野扇区。墙后不画实时目标标记，只画最后目击点。 */
export function drawMap(ctx: CanvasRenderingContext2D, game: Mission, focus: number) {
  function rect(x: number, y: number, w: number, h: number, c: string) {
    ctx.fillStyle = c
    ctx.fillRect(x, y, w, h)
  }
  function line(x: number, y: number, u: number, v: number, c: string, w = 1) {
    ctx.strokeStyle = c
    ctx.lineWidth = w
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(u, v)
    ctx.stroke()
  }
  function circle(x: number, y: number, r: number, c: string, ring = 0) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, tau)
    if (ring) {
      ctx.lineWidth = ring
      ctx.strokeStyle = c
      ctx.stroke()
    }
    else {
      ctx.fillStyle = c
      ctx.fill()
    }
  }
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, width * 2, height * 2)
  ctx.scale(2, 2)
  rect(0, 0, width, height, '#101f30')
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const l = x * tile
      const t = y * tile
      if (field[y]![x] === '#') {
        rect(l + 1, t + 1, 22, 22, '#2b4058')
        rect(l + 1, t + 1, 22, 17, '#465d72')
        rect(l + 1, t + 1, 22, 2, '#698699')
        rect(l + 6, t + 8, 12, 3, '#34485e')
      }
      else {
        rect(l + 1, t + 1, 23, 23, (x + y) % 2 ? '#142a3c' : '#152d3f')
        rect(l + 2, t + 2, 1, 1, '#456072')
      }
    }
  }
  const ex = px(exit.x)
  const ey = px(exit.y)
  circle(ex, ey, 10, '#164d52')
  circle(ex, ey, 10, '#76ffca', 1.5)
  for (let i = -3; i <= 4; i += 5) {
    line(ex - 4, ey + i + 2, ex, ey + i - 2, '#9dffca', 2)
    line(ex, ey + i - 2, ex + 4, ey + i + 2, '#9dffca', 2)
  }
  const config = game.project.perception
  const point = { x: 0, y: 0 }
  for (const [i, a] of game.agents.entries()) {
    const origin = a.unit.position
    const x = px(origin.x)
    const y = px(origin.y)
    const spread = (config.fov * Math.PI) / 180
    const rays = Math.max(12, Math.ceil(config.fov / 4))
    const length = Math.min(Math.hypot(columns, rows), config.range)
    if (!spread || !length) {
      continue
    }
    ctx.beginPath()
    ctx.moveTo(x, y)
    for (let j = 0; j <= rays; j++) {
      const angle = a.heading + (j / rays - 0.5) * spread
      const dx = Math.cos(angle)
      const dy = Math.sin(angle)
      let low = 0
      let high = length
      for (let n = 0; n < 8; n++) {
        const r = n === 0 ? high : (low + high) / 2
        point.x = origin.x + dx * r
        point.y = origin.y + dy * r
        if (game.mesh.lineClear(origin, point)) {
          low = r
          if (!n) {
            break
          }
        }
        else {
          high = r
        }
      }
      ctx.lineTo(x + dx * low * tile, y + dy * low * tile)
    }
    ctx.closePath()
    ctx.fillStyle = a.contact?.visible ? 'rgba(248,92,94,0.31)' : i === focus ? 'rgba(255,196,87,0.28)' : 'rgba(244,190,86,0.14)'
    ctx.fill()
  }
  const hero = game.hero
  let p = hero
  for (let i = game.cursor; i < game.path.length; i++) {
    const to = game.path[i]!
    line(px(p.x), px(p.y), px(to.x), px(to.y), '#5ceaca', 1.3)
    circle(px(to.x), px(to.y), 2, '#c1ffde')
    p = to
  }
  const lure = game.lure
  if (lure) {
    const x = px(lure.x)
    const y = px(lure.y)
    circle(x, y, 6, '#d38bff')
    circle(x, y, 8 + (game.step % 12) * 0.5, '#cf8df1', 1.2)
    circle(x, y, 2, '#ffffff')
  }
  for (const [i, a] of game.agents.entries()) {
    const x = px(a.unit.position.x)
    const y = px(a.unit.position.y)
    const tint = a.battery < 100 ? '#89c6ff' : a.contact?.visible ? '#ff796e' : a.contact ? '#ffb551' : a.order ? '#cba2ff' : '#ffda7a'
    if (i === focus) {
      circle(x, y, 11, '#f6fbff', 1.3)
      const mark = a.contact?.position ?? a.unit.goal
      if (mark) {
        line(x, y, px(mark.x), px(mark.y), tint)
        circle(px(mark.x), px(mark.y), 5, tint, 1.2)
      }
    }
    circle(x, y, 8, '#111934')
    circle(x, y, 7, tint)
    const c = Math.cos(a.heading)
    const s = Math.sin(a.heading)
    line(x - s * 4, y + c * 4, x + c * 6, y + s * 6, '#322d43', 2.3)
    line(x + s * 4, y - c * 4, x + c * 6, y + s * 6, '#322d43', 2.3)
    for (let j = 0; j <= i; j++) {
      rect(x - 1.5 - i * 2 + j * 4, y - 14, 3, 2, tint)
    }
  }
  const x = px(hero.x)
  const y = px(hero.y)
  circle(x, y, 10, '#122a39')
  circle(x, y, 8, '#61f0d3', 2)
  if (!game.hidden) {
    circle(x, y, 5, '#7ffce3')
  }
  else {
    line(x - 6, y + 6, x + 6, y - 6, '#75ffee', 1.5)
  }
  ctx.restore()
}
