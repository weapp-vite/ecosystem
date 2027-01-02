import type { Board, Pin } from './pinball'

const rings = ['#ff845f', '#ffcd65', '#6ce8cb']
const radiance = ['#5c3244', '#655137', '#1e5255']

/** 绘制逻辑尺寸 360 × 202 的电磁球台，线框与速度直接读取世界中的刚体。 */
export function drawPinball(c: CanvasRenderingContext2D, board: Board) {
  function rect(x: number, y: number, w: number, h: number, tint: string) {
    c.fillStyle = tint
    c.fillRect(x, y, w, h)
  }
  function circle(x: number, y: number, r: number, tint: string, width = 0) {
    c.beginPath()
    c.arc(x, y, r, 0, Math.PI * 2)
    if (width) {
      c.strokeStyle = tint
      c.lineWidth = width
      c.stroke()
    }
    else {
      c.fillStyle = tint
      c.fill()
    }
  }
  function line(x: number, y: number, ex: number, ey: number, tint: string, width = 1) {
    c.strokeStyle = tint
    c.lineWidth = width
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(ex, ey)
    c.stroke()
  }
  function shape(pin: Pin) {
    const b = pin.body
    const w = b.width
    const h = b.height
    const r = w / 2
    c.save()
    c.translate(b.x, b.y)
    c.rotate(b.angle)
    if (pin.role === 'wall') {
      rect(-w / 2, -h / 2, w, h, '#314b73')
      rect(-w * 0.48, -h * 0.1, w * 0.96, h * 0.2, '#668cb5')
    }
    else if (pin.role === 'rail') {
      rect(-w / 2, -h / 2, w, h, '#384587')
      rect(-w / 2, -h / 2, w, 3, '#b8bcff')
      rect(-w / 2, 2, w, 3, '#686bb2')
      for (let i = -21; i <= 21; i += 7) {
        line(i - 1, 1, i + 1, -1, '#dee4ff', 1.4)
      }
    }
    else if (pin.role === 'bumper') {
      const i = Number(pin.id.slice(-1))
      const tint = rings[i]!
      circle(0, 0, r + 4, radiance[i]!)
      circle(0, 0, r, tint, 2)
      circle(0, 0, r - 4, '#10233b')
      circle(0, 0, r - 6, tint, 1)
      circle(0, 0, r - 10, pin.lit ? tint : radiance[i]!)
      for (let j = 0; j < 8; j++) {
        c.rotate(Math.PI / 4)
        rect(-1, -r + 1, 2, 4, tint)
      }
      c.fillStyle = pin.lit ? '#081930' : '#fffaef'
      c.font = 'bold 11px sans-serif'
      c.textAlign = 'center'
      c.fillText(`${i + 1}`, 0, 3.5)
    }
    else {
      circle(0, 0, 12, '#2b5068')
      circle(0, 0, r, '#5e9fcc')
      circle(-1, -1, 7.4, '#b5f9ff')
      circle(-3, -3, 3.8, '#ffffff')
    }
    c.restore()
  }
  function outline(pin: Pin) {
    const b = pin.body
    const selected = board.selected === pin.id
    const touched = board.contacts.some(p => p.a === pin.id || p.b === pin.id)
    if (board.bounds) {
      c.save()
      c.translate(b.x, b.y)
      c.rotate(b.angle)
      const color = touched ? '#ff6482' : '#63efdb'
      c.lineWidth = touched ? 2 : 0.8
      c.strokeStyle = color
      if (b.shape === 'circle') {
        circle(0, 0, b.width / 2, color, touched ? 2 : 0.8)
      }
      else {
        c.strokeRect(-b.width / 2, -b.height / 2, b.width, b.height)
      }
      line(-3, 0, 3, 0, color)
      line(0, -3, 0, 3, color)
      c.restore()
    }
    if (selected) {
      const cos = Math.abs(Math.cos(b.angle))
      const sin = Math.abs(Math.sin(b.angle))
      const radius = b.width / 2
      const dx = (b.shape === 'circle' ? radius : cos * radius + (sin * b.height) / 2) + 5
      const dy = (b.shape === 'circle' ? radius : (cos * b.height) / 2 + sin * radius) + 5
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          const x = b.x + sx * dx
          const y = b.y + sy * dy
          line(x, y, x - 6 * sx, y, '#fff4b0', 1.6)
          line(x, y, x, y - 6 * sy, '#fff4b0', 1.6)
        }
      }
    }
    if (board.velocity && (b.vx || b.vy)) {
      const angle = Math.atan2(b.vy, b.vx)
      const len = Math.min(55, Math.hypot(b.vx, b.vy) * 0.15)
      c.save()
      c.translate(b.x, b.y)
      c.rotate(angle)
      line(0, 0, len, 0, '#ffe86b', 1.6)
      line(len, 0, len - 5, -3, '#ffe86b', 1.6)
      line(len, 0, len - 5, 3, '#ffe86b', 1.6)
      c.restore()
    }
  }
  c.save()
  c.scale(2, 2)
  const gradient = c.createLinearGradient(0, 0, 360, 202)
  gradient.addColorStop(0, '#152448')
  gradient.addColorStop(0.6, '#0d1b33')
  gradient.addColorStop(1, '#212448')
  c.fillStyle = gradient
  c.fillRect(0, 0, 360, 202)
  for (let i = 0; i < board.dots.length; i += 3) {
    const k = board.dots[i + 2]!
    const s = k === 1 ? 1.55 : 0.85
    rect(board.dots[i]!, board.dots[i + 1]!, s, s, k === 1 ? '#88add6' : '#3c5478')
  }
  circle(180, 99, 83, '#244163', 0.9)
  circle(180, 99, 73, '#233956', 0.6)
  for (let i = 14; i < 96; i += 8) {
    line(i, 25, i + 4, 25, '#577191')
    line(360 - i, 25, 356 - i, 25, '#577191')
  }
  c.fillStyle = '#9daed3'
  c.textAlign = 'center'
  c.font = 'bold 9px monospace'
  c.fillText('O R B I T   /   0 3', 180, 24)
  for (const pin of board.pins) {
    if (pin.role !== 'ball') {
      shape(pin)
    }
  }
  const ball = board.pins[0]!
  if (!ball.body.vx && !ball.body.vy) {
    for (let y = 99; y < 153; y += 8) {
      circle(180, y, 1.3, '#72afa8')
    }
  }
  shape(ball)
  for (const pin of board.pins) {
    outline(pin)
  }
  c.restore()
}
