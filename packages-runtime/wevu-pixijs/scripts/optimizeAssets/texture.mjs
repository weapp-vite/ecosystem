import { encodeKtx2 } from '@wevu/pixijs/codecs'
import { check, extension, save } from './files.mjs'
import { readPng } from './png.mjs'

function bcFormat(rgba) {
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] !== 255) {
      return 'bc3'
    }
  }
  return 'bc1'
}

function rgbByte(value, linear) {
  const encoded = linear ? value : value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055
  return Math.round(255 * encoded)
}

// 把像素边界放大 width / height 倍以整数计算重叠面积，奇数宽高也不会丢失边缘。
function downsample(source, colors, linear) {
  const { width: sw, height: sh, rgba: pixels } = source
  const width = Math.max(1, sw >> 1)
  const height = Math.max(1, sh >> 1)
  const rgba = new Uint8Array(width * height * 4)
  let offset = 0
  for (let y = 0; y < height; y++) {
    const top = y * sh
    const bottom = top + sh
    for (let x = 0; x < width; x++) {
      const left = x * sw
      const right = left + sw
      let r = 0
      let g = 0
      let b = 0
      let alpha = 0
      for (let sy = Math.floor(top / height); sy * height < bottom; sy++) {
        const dy = Math.min(bottom, (sy + 1) * height) - Math.max(top, sy * height)
        for (let sx = Math.floor(left / width); sx * width < right; sx++) {
          const dx = Math.min(right, (sx + 1) * width) - Math.max(left, sx * width)
          const i = (sy * sw + sx) * 4
          const weight = dx * dy * pixels[i + 3]
          alpha += weight
          r += weight * colors[pixels[i]]
          g += weight * colors[pixels[i + 1]]
          b += weight * colors[pixels[i + 2]]
        }
      }
      if (alpha) {
        rgba[offset] = rgbByte(r / alpha, linear)
        rgba[offset + 1] = rgbByte(g / alpha, linear)
        rgba[offset + 2] = rgbByte(b / alpha, linear)
        rgba[offset + 3] = Math.round(alpha / (sw * sh))
      }
      offset += 4
    }
  }
  return { width, height, rgba }
}

/** 从非交错 PNG 生成完整 KTX2 mip 链，默认 sRGB。在线性光空间按覆盖率过滤。 */
export function optimizeTexture(input, output, { format, linear = false } = {}) {
  extension(output, '.ktx2')
  check(typeof linear === 'boolean' && (format === undefined || ['bc1', 'bc3', 'rgba8'].includes(format)), 'Invalid texture options')
  const base = readPng(input)
  const selected = format ?? bcFormat(base.rgba)
  const colors = Float64Array.from({ length: 256 }, (_, i) => {
    const v = i / 255
    return linear ? v : v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  const levels = [base]
  let image = base
  while (image.width > 1 || image.height > 1) {
    image = downsample(image, colors, linear)
    levels.push(image)
  }
  const data = encodeKtx2(levels, { format: selected, srgb: !linear })
  return { output, bytes: save([[output, data]]), format: selected, width: base.width, height: base.height, levels: levels.length }
}
