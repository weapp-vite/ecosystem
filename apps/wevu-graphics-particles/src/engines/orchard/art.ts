// 亮面、果皮、背光面、轮廓。小果实的线条按品种加粗，缩放缓存时仍和直绘一致。
const palette = [
  ['#a8bfff', '#8295ec', '#565cbb', '#303666'],
  ['#ff969b', '#ff586d', '#d73159', '#812446'],
  ['#ffda78', '#ffab37', '#ef7321', '#9b491b'],
  ['#e2f589', '#b5df50', '#7ab942', '#386637'],
  ['#ffdfbb', '#ffae9d', '#f37e86', '#a64750'],
  ['#ff9870', '#ff604a', '#d83d37', '#8a302c'],
  ['#fff699', '#fcde60', '#eab13e', '#866322'],
  ['#d9f6ae', '#92d69b', '#52b389', '#256355'],
  ['#aadf70', '#68bd65', '#39965c', '#205840'],
] as const

const ink = '#20483c'
const cream = '#fff8de'
const turn = Math.PI * 2

type Pen = CanvasRenderingContext2D

function spot(c: Pen, color: string, x: number, y: number, rx: number, ry = rx, tilt = 0) {
  c.beginPath()
  c.save()
  c.translate(x, y)
  c.rotate(tilt)
  c.scale(rx, ry)
  c.arc(0, 0, 1, 0, turn)
  c.restore()
  c.fillStyle = color
  c.fill()
}

function curve(c: Pen, color: string, width: number, x: number, y: number, cx: number, cy: number, endX: number, endY: number) {
  c.beginPath()
  c.moveTo(x, y)
  c.quadraticCurveTo(cx, cy, endX, endY)
  c.lineWidth = width
  c.strokeStyle = color
  c.stroke()
}

function sprig(c: Pen, level: number) {
  c.save()
  c.translate(0, level === 1 ? -40 : -57)
  if (level === 1) {
    curve(c, ink, 10, 0, 0, -4, -30, 17, -52)
    curve(c, '#a9ce58', 4, 0, -3, 0, -31, 17, -50)
    c.translate(5, -24)
  }
  else if (level >= 5) {
    curve(c, '#67412b', 8, 0, 2, -8, -19, -2, -35)
  }
  if (level === 3 || level === 6) {
    c.scale(-1, 1)
  }
  c.beginPath()
  c.moveTo(0, 0)
  c.quadraticCurveTo(7, -36, 51, -21)
  c.quadraticCurveTo(36, 11, 0, 0)
  c.fillStyle = '#60b951'
  c.fill()
  c.strokeStyle = ink
  c.lineWidth = level < 4 ? 6 : 4
  c.stroke()
  curve(c, '#22653e', 3, 2, -1, 13, -12, 33, -16)
  c.restore()
}

function rind(c: Pen, watermelon: boolean) {
  if (watermelon) {
    // 切面外圈留一圈深浅相间的瓜皮。
    for (let i = 0; i < 16; i++) {
      c.rotate(turn / 16)
      curve(c, '#257653', 9, -4, -96, 3, -86, 0, -78)
    }
    spot(c, '#dff397', 0, 0, 84)
    spot(c, '#fff1b8', 0, 0, 80)
    spot(c, '#f45755', 0, 0, 75)
    spot(c, '#ff7864', -2, -4, 70)
    for (let i = 0; i < 10; i++) {
      c.rotate(turn / 10)
      spot(c, '#613737', 0, -59, 3.4, 6, 0.18)
    }
  }
  else {
    for (let i = 0; i < 12; i++) {
      c.rotate(turn / 12)
      curve(c, '#d6f3a3', 3, -26, -96, -19, -71, 23, -53)
      curve(c, '#d6f3a3', 3, 26, -96, 19, -71, -23, -53)
    }
    spot(c, '#daf4ae', 0, 0, 63)
    spot(c, '#b9e991', 0, 0, 60)
  }
}

function features(c: Pen, level: number) {
  const color = level === 0 ? '#25234e' : level === 1 || level === 5 ? '#552334' : ink
  const small = level <= 2
  const eye = small ? 10 : 7
  c.save()
  if (level >= 7) {
    c.scale(0.79, 0.79)
  }
  else {
    c.translate(0, 9)
  }
  for (let side = -1; side <= 1; side += 2) {
    const x = 32 * side
    spot(c, level === 1 || level === 5 ? '#ffac95' : '#ff8390', 48 * side, 18, 13, 7, side * -0.14)
    if (level === 4 || level === 7 || (level === 3 && side === 1)) {
      const bend = level === 4 ? 10 : -14
      curve(c, color, 6, x - 10, 1, x, bend, x + 10, 1)
    }
    else {
      spot(c, color, x, 0, eye, eye * 1.36)
      spot(c, cream, x - 2, -4, eye * 0.34)
    }
  }
  if (level === 0 || level === 6) {
    spot(c, color, 0, 18, 6, 8)
  }
  else if (level === 2 || level === 7 || level === 8) {
    c.beginPath()
    c.moveTo(-15, 12)
    c.quadraticCurveTo(0, 15, 15, 12)
    c.bezierCurveTo(14, 39, -14, 39, -15, 12)
    c.fillStyle = color
    c.fill()
    spot(c, '#ff9c89', 0, 26, 7, 3.5)
  }
  else if (level === 5) {
    curve(c, color, 5, -15, 14, -8, 26, 0, 15)
    curve(c, color, 5, 0, 15, 8, 26, 15, 14)
  }
  else {
    curve(c, color, small ? 8 : 5, -11, 13, 0, 29, 11, 13)
  }
  c.restore()
}

/** 在半径内绘制果实，旋转角度以弧度计。 */
export function drawFruit(ctx: CanvasRenderingContext2D, level: number, x: number, y: number, r: number, angle = 0): void {
  const [light, skin, shade, edge] = palette[level]!
  const width = level < 2 ? 10 : level < 4 ? 7 : 4.5
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.scale(r / 100, r / 100)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const radius = 100 - width / 2
  ctx.beginPath()
  ctx.arc(0, 0, radius, 0, turn)
  const paint = ctx.createRadialGradient(-31, -42, 5, -9, -13, 113)
  paint.addColorStop(0, light)
  paint.addColorStop(0.65, skin)
  paint.addColorStop(0.94, shade)
  paint.addColorStop(1, skin)
  ctx.fillStyle = paint
  ctx.fill()
  ctx.save()
  ctx.clip()
  if (level >= 7) {
    rind(ctx, level === 8)
  }
  else if (level === 0) {
    ctx.save()
    ctx.translate(6, -52)
    ctx.beginPath()
    for (let i = 0; i < 10; i++) {
      ctx.lineTo(0, i % 2 ? -13 : -27)
      ctx.rotate(turn / 10)
    }
    ctx.fillStyle = edge
    ctx.fill()
    spot(ctx, shade, 0, 0, 8)
    ctx.restore()
  }
  else {
    if (level === 4) {
      curve(ctx, shade, 5, -3, -96, 20, -69, 9, -31)
      curve(ctx, shade, 4, 6, 70, 5, 87, -4, 97)
    }
    if (level === 2 || level === 3 || level === 6) {
      spot(ctx, shade, 55, -34, 4)
      spot(ctx, shade, 67, -23, 3)
      spot(ctx, shade, 69, -40, 2.5)
      spot(ctx, shade, -34, 60, 3)
      spot(ctx, shade, -46, 55, 2.5)
    }
    spot(ctx, shade, 0, level === 1 ? -40 : -56, 17, 6)
    sprig(ctx, level)
  }
  ctx.restore()
  ctx.beginPath()
  ctx.arc(0, 0, radius, 0, turn)
  ctx.lineWidth = width
  ctx.strokeStyle = edge
  ctx.stroke()
  spot(ctx, cream, -53, -51, 17, 7, -0.82)
  spot(ctx, cream, -68, -29, 4)
  features(ctx, level)
  ctx.restore()
}
