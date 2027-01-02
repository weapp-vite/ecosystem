import type { Port } from './beacon'

/** 以航线进度决定船位，所有颜色、像素船和目标顺序均来自同一版已校验的素材。 */
export function paintHarbor(c: CanvasRenderingContext2D, port: Port, delivered: number) {
  const [top, sky, horizon, glow, far, middle, cliff, sea, waves, deep, foam, paint] = port.colors
  function rect(x: number, y: number, w: number, h: number, color: string) {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  function dot(x: number, y: number, r: number, color: string) {
    c.fillStyle = color
    c.beginPath()
    c.arc(x, y, r, 0, Math.PI * 2)
    c.fill()
  }
  function poly(color: string, ...points: number[]) {
    c.fillStyle = color
    c.beginPath()
    c.moveTo(points[0], points[1])
    for (let i = 2; i < points.length; i += 2) {
      c.lineTo(points[i], points[i + 1])
    }
    c.closePath()
    c.fill()
  }
  function stripe(y: number, bottom: number, a: string, b: string) {
    const gradient = c.createLinearGradient(0, y, 0, bottom)
    gradient.addColorStop(0, a)
    gradient.addColorStop(1, b)
    c.fillStyle = gradient
    c.fillRect(0, y, 720, bottom - y)
  }
  c.save()
  stripe(0, 140, top, sky)
  stripe(140, 209, sky, horizon)
  if (port.night) {
    for (let i = 0; i < 83; i++) {
      dot((i * 223) % 719, 8 + ((i * i * 11) % 136), i % 6 === 0 ? 1.9 : 1, glow)
    }
    for (let i = 0; i < 48; i++) {
      c.globalAlpha = 0.045
      const x = i * 15
      poly(foam, x, 0, x + 48, 0, x + 4, 90 + 32 * Math.sin(i / 7), x - 38, 85 + 32 * Math.sin(i / 7))
    }
    c.globalAlpha = 1
  }
  else {
    c.globalAlpha = 0.42
    for (const [x, y] of [
      [49, 58],
      [380, 42],
      [292, 130],
      [615, 76],
    ]) {
      rect(x - 35, y + 1, 158, 4, glow)
      rect(x, y - 5, 95, 7, glow)
      rect(x + 14, y - 11, 39, 6, glow)
      rect(x + 105, y - 6, 27, 2, glow)
    }
    c.globalAlpha = 1
  }
  const sun = port.night ? 508 : 445
  c.globalAlpha = 0.16
  dot(sun, 109, 72, glow)
  c.globalAlpha = 0.26
  dot(sun, 109, 58, glow)
  c.globalAlpha = 1
  dot(sun, 109, 46, glow)
  if (port.night) {
    dot(sun - 16, 95, 36, sky)
  }
  for (let layer = 0; layer < 2; layer++) {
    const points = [-4, 211]
    for (let x = -4; x <= 750; x += 27) {
      points.push(x, 174 + layer * 17 - 19 * Math.sin(x / 65 + layer * 19) - 11 * Math.cos(x / 24) - Math.abs(x - 365) * 0.08)
    }
    poly(layer ? middle : far, ...points, 750, 211)
  }
  stripe(208, 354, sea, waves)
  stripe(354, 420, waves, deep)
  for (let i = 0; i < 34; i++) {
    c.globalAlpha = (36 - i) / 70
    rect(sun - 14 - ((i * 29) % 42), 211 + i * 4, 18 + ((i * 13) % 65), 2.4, glow)
  }
  c.globalAlpha = 1
  poly(cliff, 0, 140, 48, 169, 112, 164, 190, 201, 231, 211, 0, 218)
  poly(cliff, 720, 127, 666, 152, 622, 154, 568, 182, 515, 200, 492, 207, 720, 224)
  for (let i = 0; i < 7; i++) {
    const x = 544 + i * 26
    const y = 183 - i * 3 - (i % 3) * 9
    rect(x, y, 25, 204 - y, cliff)
    poly(cliff, x - 4, y, x + 13, y - 12, x + 29, y)
    rect(x + 4, y + 5, 5, 7, horizon)
    rect(x + 16, y + 5, 4, 7, glow)
  }
  c.globalAlpha = port.night ? 0.3 : 0.15
  poly(glow, 113, 85, 369, 30, 355, 112)
  c.globalAlpha = 1
  poly('#FFF2CE', 72, 176, 88, 98, 117, 98, 135, 185)
  poly(paint, 82, 130, 87, 109, 119, 109, 123, 130)
  poly(paint, 74, 165, 79, 146, 127, 146, 132, 166)
  rect(79, 94, 46, 8, deep)
  rect(86, 74, 31, 21, cliff)
  rect(91, 78, 21, 16, glow)
  poly(paint, 79, 74, 101, 55, 125, 74)
  rect(100, 48, 3, 11, deep)
  dot(101, 47, 4, glow)
  rect(99, 132, 6, 10, deep)
  for (let i = 0; i < 3; i++) {
    const x = 238 + i * 32
    const y = 73 + (i % 2) * 16
    poly(deep, x - 12, y - 6, x, y - 2, x + 11, y - 7, x, y + 3)
  }
  for (let i = 0; i < 94; i++) {
    const y = 218 + ((i * 31) % 198)
    c.globalAlpha = i % 4 === 0 ? 0.48 : 0.21
    rect((i * i * 5 + 79 * i) % 720, y, 5 + ((i * 19) % 47), 2, i % 2 === 0 ? foam : glow)
  }
  const hull = ['', deep, '#FCF4D7', paint, '#69DCE3', horizon]
  const boatX = delivered ? 112 + port.course[delivered - 1] * 248 : 360
  c.globalAlpha = 0.32
  rect(boatX - 98, 288, 197, 7, deep)
  rect(boatX - 63, 297, 130, 4, deep)
  c.globalAlpha = 1
  for (let i = 0; i < port.ship.length; i++) {
    const color = port.ship[i]
    if (color) {
      rect(boatX - 81 + (i % 27) * 6, 181 + Math.floor(i / 27) * 6, 6, 6, hull[color])
    }
  }
  for (let i = 0; i < 3; i++) {
    const x = 112 + i * 248
    const y = 353
    const lit = port.course[delivered] === i
    if (lit) {
      c.globalAlpha = 0.2
      dot(x, y, 47, glow)
      c.globalAlpha = 0.39
      dot(x, y, 36, glow)
      c.globalAlpha = 1
      poly(glow, x - 10, y - 51, x + 10, y - 51, x, y - 39)
    }
    dot(x, y, 25, lit ? glow : foam)
    dot(x, y, 20, lit ? paint : deep)
    c.fillStyle = glow
    c.font = 'bold 24px sans-serif'
    c.textAlign = 'center'
    c.fillText(String(i + 1), x, y + 8)
    rect(x - 39, y + 26, 78, 6, lit ? horizon : foam)
    rect(x - 25, y + 35, 50, 3, lit ? glow : sea)
  }
  c.restore()
}
