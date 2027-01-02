import type { ShotFrame } from '@wevu/pixijs/story'

export const width = 360
export const height = 196
export const sparks = [
  { x: 46, y: 151 },
  { x: 192, y: 142 },
]
export const light = { x: 104, y: 61 }
export const sprites = ['boat', 'whale', 'letter']
export const skies = ['twilight', 'night', 'dawn']
const colors = {
  twilight: [
    [43, 56, 107],
    [244, 142, 114],
    [255, 204, 137],
    [48, 95, 134],
    [21, 42, 73],
  ],
  night: [
    [9, 19, 55],
    [61, 72, 133],
    [128, 137, 184],
    [39, 76, 127],
    [8, 29, 64],
  ],
  dawn: [
    [41, 116, 160],
    [248, 173, 137],
    [255, 226, 173],
    [54, 148, 162],
    [26, 73, 112],
  ],
}
const tau = Math.PI * 2
function blend(a: number[], b: number[], u: number) {
  const v = (i: number) => Math.round(a[i]! + (b[i]! - a[i]!) * u)
  return `rgb(${v(0)},${v(1)},${v(2)})`
}
export interface Illustration {
  backdrop: string
  actor: string
  shine: boolean
  targets: readonly { x: number, y: number }[]
  frame?: ShotFrame
}
/** 灯塔、船、云鲸与来信都是游戏自绘图形。交互点和角色都使用逻辑画布坐标。 */
export function paintLetter(ctx: CanvasRenderingContext2D, scene: Illustration) {
  const { backdrop, actor, shine, targets, frame } = scene
  const night = backdrop === 'night'
  const palette = colors[backdrop as keyof typeof colors] ?? colors.twilight
  function rect(x: number, y: number, w: number, h: number, fill: string) {
    ctx.fillStyle = fill
    ctx.fillRect(x, y, w, h)
  }
  function dot(x: number, y: number, r: number, fill: string) {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.arc(x, y, r, 0, tau)
    ctx.fill()
  }
  function polygon(points: number[], fill: string) {
    ctx.beginPath()
    ctx.moveTo(points[0]!, points[1]!)
    for (let i = 2; i < points.length; i += 2) {
      ctx.lineTo(points[i]!, points[i + 1]!)
    }
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
  }
  function glint(x: number, y: number, s: number) {
    polygon(
      [x, y - s, x + 1.6, y - 1.7, x + s * 0.7, y, x + 1.6, y + 1.7, x, y + s, x - 1.6, y + 1.7, x - s * 0.7, y, x - 1.6, y - 1.7],
      '#fff4bf',
    )
  }
  function sprite(id: string) {
    if (id === 'letter') {
      rect(-12, -8, 24, 16, '#ffebbd')
      polygon([-12, -8, 0, 2, 12, -8, 12, -5, 0, 5, -12, -5], '#bb6d48')
      dot(0, 1, 3.2, '#de5e44')
    }
    else if (id === 'boat') {
      polygon([-35, -5, 36, -5, 25, 6, -25, 6], '#302e48')
      rect(-29, -4, 55, 3, '#c75846')
      rect(-15, -20, 31, 14, '#f6d7a4')
      rect(-18, -21, 37, 4, '#4c4660')
      rect(-6, -31, 7, 10, '#323147')
      rect(12, -38, 2, 20, '#402f47')
      polygon([14, -38, 29, -34, 14, -31], '#f57451')
      for (let i = 0; i < 3; i++) {
        rect(-11 + i * 9, -15, 6, 6, '#39708a')
      }
    }
    else if (id === 'whale') {
      polygon([11, -5, 42, -10, 52, -26, 54, -14, 66, -14, 57, -5, 45, -4, 22, 10], '#4eb7ce')
      dot(-11, -2, 24, '#75d6e3')
      dot(4, -1, 22, '#75d6e3')
      polygon([-34, -3, -25, -20, -8, -26, 25, -13, 39, -10, 9, 4, -20, 8], '#4278b6')
      polygon([-33, 7, -19, 9, -3, 8, 22, 3, 11, 15, -10, 21, -24, 18], '#f6ead1')
      polygon([0, 4, 23, 19, 12, 3], '#507fc1')
      dot(-21, 0, 3, '#1e344d')
      dot(-22, -1, 0.9, '#ffffff')
      glint(2, -11, 4)
      glint(-8, -37, 5)
      glint(6, -32, 3)
    }
  }
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, width * 2, height * 2)
  ctx.scale(2, 2)
  rect(0, 0, width, height, '#0b1632')
  if (frame) {
    const camera = frame.camera
    ctx.globalAlpha = camera.alpha
    ctx.translate(width / 2, height / 2)
    ctx.scale(camera.scale, camera.scale)
    ctx.translate(-camera.x * width, -camera.y * height)
  }
  for (let i = 0; i < 24; i++) {
    rect(-90, i * 5 - 2, 540, 6, i < 14 ? blend(palette[0]!, palette[1]!, i / 14) : blend(palette[1]!, palette[2]!, (i - 14) / 10))
  }
  for (let i = 0; i < 38; i++) {
    const x = (i * 97 + 37) % 375
    const y = (i * i * 73 + 17) % 71
    rect(x, y, 1.2, 1.2, '#ffefd4')
  }
  dot(264, 60, 38, 'rgba(255,229,173,0.12)')
  dot(264, 60, 27, 'rgba(255,229,173,0.18)')
  dot(264, 60, 20, night ? '#fff8df' : '#ffe598')
  if (night) {
    dot(272, 54, 18, '#465789')
  }
  for (const [x, y] of [
    [44, 38],
    [164, 61],
    [315, 82],
  ] as const) {
    dot(x, y, 7, '#ffd3af')
    dot(x + 12, y - 4, 11, '#ffd3af')
    dot(x + 24, y, 7, '#ffd3af')
    rect(x, y, 23, 7, '#ffd3af')
  }
  polygon([-42, 118, 36, 86, 76, 102, 135, 81, 168, 91, 214, 111, 267, 96, 286, 104, 344, 86, 441, 120], '#526684')
  for (let i = 0; i < 20; i++) {
    rect(-90, 114 + i * 5, 540, 6, blend(palette[3]!, palette[4]!, Math.min(1, i / 16)))
  }
  for (let i = 0; i < 55; i++) {
    const x = (i * 103) % 365
    const y = 116 + ((i * 29) % 77)
    rect(x, y, 7 + (i % 11), 1.1, 'rgba(152,231,246,0.36)')
    if (i < 17) {
      rect(249 + Math.sin(i * 2) * 10, 116 + i * 3, 28 - i, 1.6, '#f1c688')
    }
  }
  polygon([-52, 93, 8, 108, 47, 92, 118, 106, 166, 135, 211, 148, 222, 165, 118, 191, -52, 188], '#28384d')
  polygon([-30, 103, 43, 95, 117, 100, 165, 129, 99, 125, 79, 133, 20, 127, -30, 131], '#43817c')
  polygon([63, 121, 77, 92, 114, 90, 148, 109, 155, 125], '#2e495b')
  polygon([95, 66, 113, 66, 120, 111, 89, 111], '#ffe9c1')
  polygon([93, 80, 115, 76, 117, 89, 91, 94], '#df634f')
  polygon([104, 66, 113, 66, 120, 111, 110, 111], 'rgba(60,39,63,.22)')
  rect(93, 55, 22, 13, '#21364b')
  rect(96, 57, 16, 8, shine ? '#fff4ab' : '#547589')
  rect(103, 56, 2, 10, '#21364b')
  rect(90, 66, 28, 4, '#172e44')
  polygon([89, 55, 104, 44, 119, 55], '#ed7353')
  rect(103, 36, 2, 10, '#243856')
  dot(104, 35, 2.2, '#ffd69c')
  if (shine) {
    polygon([106, 61, 405, 21, 405, 88], 'rgba(255,238,173,.27)')
    dot(104, 61, 13, 'rgba(255,222,119,.27)')
    glint(104, 61, 7)
  }
  rect(122, 118, 26, 15, '#ffdaa0')
  polygon([117, 119, 133, 105, 153, 119], '#bd5546')
  rect(132, 121, 6, 12, '#383f55')
  rect(123, 122, 5, 6, '#fffa98')
  for (let i = 0; i < 7; i++) {
    rect(160 + i * 10, 151, 8, 5, '#bb815d')
    if (i % 3 === 0) {
      rect(162 + i * 10, 146, 4, 18, '#794f4e')
    }
  }
  for (const t of targets) {
    dot(t.x, t.y, 15, 'rgba(255,204,92,.25)')
    dot(t.x, t.y, 9, '#e79545')
    glint(t.x, t.y, 9)
  }
  if (frame) {
    for (const item of frame.actors) {
      ctx.save()
      ctx.translate(item.x * width, item.y * height)
      ctx.scale(item.scale, item.scale)
      ctx.globalAlpha = item.alpha * frame.camera.alpha
      sprite(item.id)
      ctx.restore()
    }
  }
  else if (actor) {
    ctx.save()
    ctx.translate(actor === 'letter' ? 302 : 256, actor === 'letter' ? 144 : 139)
    sprite(actor)
    ctx.restore()
  }
  ctx.restore()
}
