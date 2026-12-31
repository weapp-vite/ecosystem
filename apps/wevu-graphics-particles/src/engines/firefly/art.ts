type Pen = CanvasRenderingContext2D
const turn = Math.PI * 2
const ink = '#201834'

function fill(c: Pen, color: string | CanvasGradient, edge = '') {
  c.closePath()
  if (edge) {
    c.strokeStyle = edge
    c.lineWidth = 4
    c.stroke()
  }
  c.fillStyle = color
  c.fill()
}

function spot(c: Pen, color: string | CanvasGradient, x: number, y: number, rx: number, ry = rx, edge = '') {
  c.beginPath()
  c.save()
  c.translate(x, y)
  c.scale(rx, ry)
  c.arc(0, 0, 1, 0, turn)
  c.restore()
  fill(c, color, edge)
}

function glow(c: Pen, color: string, x: number, y: number, radius: number) {
  const light = c.createRadialGradient(x, y, 0, x, y, radius)
  light.addColorStop(0, color)
  light.addColorStop(1, 'rgba(0,0,0,0)')
  spot(c, light, x, y, radius)
}

function leaf(c: Pen, length: number, width: number, shade: string, light: string) {
  c.beginPath()
  c.moveTo(0, 0)
  c.quadraticCurveTo(-width, -length * 0.45, 0, -length)
  c.quadraticCurveTo(width, -length * 0.65, 0, 0)
  fill(c, shade)
  c.beginPath()
  c.moveTo(0, 0)
  c.quadraticCurveTo(-width, -length * 0.45, 0, -length)
  c.quadraticCurveTo(-width * 0.14, -length * 0.5, 0, 0)
  fill(c, light)
}

export function paintForest(c: Pen): void {
  // 固定林地纹理，重建画布时草丛与萤光不跳动。
  let seed = 739
  function random() {
    seed = seed * 16807 % 2147483647
    return seed / 2147483647
  }
  c.save()
  c.translate(170, 230)
  c.scale(1, 460 / 340)
  const clearing = c.createRadialGradient(-26, -54, 0, 0, 0, 225)
  clearing.addColorStop(0, '#226264')
  clearing.addColorStop(0.52, '#124549')
  clearing.addColorStop(0.8, '#092d39')
  clearing.addColorStop(1, '#041524')
  c.fillStyle = clearing
  c.fillRect(-170, -170, 340, 340)
  c.restore()

  for (let i = 0; i < 220; i++) {
    const x = random() * 340
    const y = random() * 460
    const size = 3 + random() * 6
    spot(c, 'rgba(3,28,43,0.12)', x, y, size * 1.6, size * 0.54)
    if (i % 3 === 0) {
      spot(c, 'rgba(134,224,177,0.09)', x, y - size, size * 2, size * 0.8)
      continue
    }
    c.save()
    c.translate(x, y)
    c.rotate(random() - 1)
    for (let blade = 0; blade < 3; blade++) {
      leaf(c, size * (0.5 + random()), 1.8, '#105053', 'rgba(97,188,149,0.26)')
      c.rotate(0.57)
    }
    c.restore()
  }

  // 沿四边向内铺两层树叶，角落有更长的蕨叶。
  c.save()
  for (let side = 0; side < 4; side++) {
    const span = side % 2 ? 460 : 340
    for (let layer = 0; layer < 2; layer++) {
      for (let x = 0; x < span; x += 13 + random() * 16) {
        const length = 18 + random() * 20 + Math.max(0, 28 - Math.min(x, span - x) / 2)
        c.save()
        c.translate(x, -layer * 9)
        c.rotate(Math.PI - 1.1 + random() * 0.42)
        for (let j = 0; j < 5; j++) {
          const h = length * (0.58 + random() * 0.48)
          if (layer) {
            leaf(c, h, h * 0.54, '#051928', '#0a3039')
          }
          else {
            leaf(c, h, h * 0.38, '#0a3542', j % 2 ? '#176054' : '#12505a')
          }
          c.rotate(0.48)
        }
        c.restore()
      }
    }
    c.translate(span, 0)
    c.rotate(Math.PI / 2)
  }
  c.restore()

  for (let i = 0; i < 58; i++) {
    const x = random() * 340
    const y = random() * 460
    if (Math.min(x, y, 340 - x, 460 - y) < 35) {
      glow(c, 'rgba(64,255,216,0.32)', x, y, 15)
      for (let j = 0; j < 3; j++) {
        spot(c, '#6abfb1', x + random() * 7, y + random() * 6, 1.3)
      }
    }
    else {
      spot(c, 'rgba(209,255,181,0.48)', x, y, 0.45 + random() * 0.65)
    }
  }
}

function mirror(c: Pen, draw: () => void) {
  draw()
  c.save()
  c.scale(-1, 1)
  draw()
  c.restore()
}

function firefly(c: Pen) {
  glow(c, '#ffcf42', 0, 2, 31)
  mirror(c, () => {
    c.beginPath()
    c.moveTo(7, 6)
    c.bezierCurveTo(31, -22, 39, 4, 18, 8)
    c.bezierCurveTo(34, 14, 17, 27, 7, 6)
    fill(c, '#a9fff4', ink)
    spot(c, '#ffffff', 24, -1, 4, 3)
    c.beginPath()
    c.moveTo(4, -14)
    c.quadraticCurveTo(5, -23, 12, -25)
    c.lineWidth = 3
    c.strokeStyle = ink
    c.stroke()
    spot(c, '#ffef81', 12, -25, 3, 3, ink)
  })
  spot(c, '#ff9424', 0, 13, 11, 13, ink)
  spot(c, '#ffef68', 0, 16, 9, 8)
  spot(c, '#fffde7', 0, 17, 6, 5)
  c.beginPath()
  c.moveTo(-11, 0)
  c.lineTo(-15, 17)
  c.lineTo(0, 10)
  c.lineTo(15, 17)
  c.lineTo(11, 0)
  fill(c, '#ee711e', ink)
  spot(c, '#ffb323', 0, -5, 18, 16, ink)
  spot(c, '#ffed75', 0, -7, 17, 13)
  spot(c, '#302137', 0, -4, 14, 11)
  mirror(c, () => {
    spot(c, '#fffde3', 6, -5, 3.4, 5.1)
    spot(c, '#ff8f69', 10, 0, 2, 1.4)
  })
  spot(c, '#fffde3', 0, 10, 3)
}

function enemy(c: Pen, kind: number) {
  if (kind === 1) {
    c.beginPath()
    for (let i = 0; i < 16; i++) {
      const radius = i % 2 ? 17 : 26
      c.lineTo(Math.sin(i * turn / 16) * radius, -Math.cos(i * turn / 16) * radius)
    }
    fill(c, '#ff719b', ink)
    spot(c, '#df225e', 0, 1, 17)
    spot(c, '#ffb0bf', -7, -12, 5, 2)
  }
  else if (kind === 2) {
    mirror(c, () => {
      c.beginPath()
      c.moveTo(5, 0)
      c.quadraticCurveTo(21, -21, 30, -7)
      c.quadraticCurveTo(25, -3, 28, 7)
      c.quadraticCurveTo(19, 3, 19, 14)
      c.lineTo(5, 8)
      fill(c, '#ab73ff', ink)
      c.beginPath()
      c.moveTo(2, -9)
      c.lineTo(16, -23)
      c.lineTo(14, -1)
      fill(c, '#e7acff', ink)
    })
    spot(c, '#783ec7', 0, 3, 16, 17, ink)
  }
  else {
    mirror(c, () => {
      for (let y = -6; y <= 12; y += 9) {
        spot(c, ink, 18, y, 7, 3)
      }
      c.beginPath()
      c.moveTo(4, -9)
      c.quadraticCurveTo(15, -16, 13, -26)
      c.quadraticCurveTo(25, -17, 15, -4)
      fill(c, '#ffe39e', ink)
    })
    spot(c, '#9d3726', 0, 4, 20, 20, ink)
    mirror(c, () => {
      spot(c, '#ff862e', 9, 6, 8, 15)
      spot(c, '#ffd06b', 12, 10, 3)
    })
    spot(c, '#ffb441', 0, -6, 17, 11)
    c.translate(0, -6)
  }
  spot(c, ink, 0, 0, 14, 9)
  mirror(c, () => {
    c.beginPath()
    c.moveTo(2, -1)
    c.lineTo(11, -5)
    c.quadraticCurveTo(10, 7, 3, 3)
    fill(c, '#fff2ad')
  })
}

export function paintSprite(c: Pen, kind: number): void {
  c.save()
  c.lineJoin = 'round'
  if (kind === 0) {
    firefly(c)
  }
  else if (kind <= 3) {
    enemy(c, kind)
  }
  else {
    const color = kind === 6 ? '#ffcc38' : kind === 5 ? '#38ffae' : '#35faff'
    glow(c, color, 0, 0, 32)
    if (kind === 4) {
      c.beginPath()
      c.moveTo(0, 30)
      c.bezierCurveTo(-1, 20, -29, -25, 0, -25)
      c.bezierCurveTo(29, -25, 1, 20, 0, 30)
      fill(c, color)
      spot(c, '#ffffff', 0, -8, 9, 15)
    }
    else {
      const width = kind === 5 ? 20 : 7
      c.beginPath()
      c.moveTo(0, -25)
      c.lineTo(width, 0)
      c.lineTo(0, 25)
      c.lineTo(-width, 0)
      fill(c, color, kind === 5 ? '#dcfff4' : '')
      if (kind === 5) {
        c.beginPath()
        c.moveTo(-20, 0)
        c.lineTo(0, 0)
        c.lineTo(0, 25)
        fill(c, '#009a87')
        spot(c, '#ffffff', -4, -7, 5)
      }
      else {
        spot(c, '#ffffff', 0, 0, 22, 5)
      }
    }
  }
  c.restore()
}
