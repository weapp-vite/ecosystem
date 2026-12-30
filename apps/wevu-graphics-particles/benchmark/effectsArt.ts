import type { Pixels2D } from '@wevu/pixijs/effects'

// 宿主只需支持标准 RGBA8 上传；用相同的像素输入比较批次与滤镜，避免网络和解码差异。
function image(width: number, height: number, paint: (x: number, y: number, out: Uint8Array, i: number) => void): Pixels2D {
  const pixels = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    paint(i % width - width / 2 + 0.5, Math.floor(i / width) - height / 2 + 0.5, pixels, 4 * i)
  }
  return { width, height, pixels }
}

function star(r: number, g: number, b: number) {
  return image(38, 38, (x, y, out, i) => {
    const k = Math.sqrt(Math.abs(x)) + Math.sqrt(Math.abs(y))
    out[i] = r
    out[i + 1] = g
    out[i + 2] = b
    out[i + 3] = Math.round(255 * Math.min(1, Math.max(0, 4.3 - k) * 3))
  })
}

export function orbitalArt() {
  const planet = image(270, 194, (x, y, out, i) => {
    const d = Math.sqrt(x * x + y * y)
    const ring = Math.sqrt(x * x + 16 * y * y)
    const band = ring >= 92 && ring <= 129 && (ring < 115 || ring > 119)
    if (band && (d > 80 || y > 0)) {
      out[i] = 255
      out[i + 1] = ring < 98 ? 158 : 221
      out[i + 2] = ring < 98 ? 116 : 151
      out[i + 3] = ring > 126 ? 142 : 255
    }
    else if (d < 80) {
      const lat = y - 7 * Math.cos(x * 0.025) + 2 * Math.sin(x * 0.047)
      const shade = Math.max(0, Math.min(1, 0.8 + (x - y) / 150 - (d / 86) ** 3 * 0.25))
      const stripe = Math.sin(lat / 4) + 0.5 * Math.cos(lat / 1.8)
      out[i] = 125 + 100 * shade + stripe * 13
      out[i + 1] = 61 + 81 * shade + stripe * 16
      out[i + 2] = 185 + 49 * shade + stripe * 9
      out[i + 3] = 255
    }
  })
  const mask = image(384, 288, (x, y, out, i) => {
    const d = Math.sqrt((x / 1.42) ** 2 + y * y)
    const radius = 102 + 14 * Math.cos(6 * Math.atan2(y, x / 1.42))
    out[i + 3] = Math.round(255 * Math.min(1, Math.max(0, (radius - d) / 14)))
  })
  const background = image(192, 144, (x, y, out, i) => {
    const light = Math.max(0, 1 - (x * x + y * y) / 12000)
    out[i] = 16 + 30 * light
    out[i + 1] = 18 + 18 * light
    out[i + 2] = 44 + 48 * light
    out[i + 3] = 255
  })
  return { pages: [planet, star(255, 244, 186), star(103, 239, 247), star(240, 177, 255)], mask, background }
}
