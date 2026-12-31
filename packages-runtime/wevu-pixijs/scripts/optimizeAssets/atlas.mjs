import { Buffer } from 'node:buffer'
import { basename } from 'node:path'
import pngjs from 'pngjs'
import { check, extension, save } from './files.mjs'
import { readPng } from './png.mjs'

function place(sprites, limit, padding) {
  let x = 0
  let y = 0
  let width = 0
  let height = 0
  for (const sprite of sprites) {
    const w = sprite.width + padding * 2
    const h = sprite.height + padding * 2
    if (x + w > limit) {
      x = 0
      y = height
    }
    sprite.x = x + padding
    sprite.y = y + padding
    x += w
    width = Math.max(width, x)
    height = Math.max(height, y + h)
  }
  return { width, height }
}

// 边缘像素扩展到留白区，线性采样时不会读到相邻精灵的颜色。
function copySprite(data, stride, { x, y, width, height, rgba }, padding) {
  for (let row = -padding; row < height + padding; row++) {
    const start = Math.max(0, Math.min(row, height - 1)) * width * 4
    const end = start + width * 4
    const dest = ((y + row) * stride + x) * 4
    data.set(rgba.subarray(start, end), dest)
    if (padding) {
      data.fill(rgba.subarray(start, start + 4), dest - padding * 4, dest)
      data.fill(rgba.subarray(end - 4, end), dest + width * 4, dest + (width + padding) * 4)
    }
  }
}

/** 打包单页 PNG 及可交给 loadSpriteAtlas 的 JSON；帧名使用带扩展名的文件名。 */
export function packAtlas(inputs, output, { size = 2048, padding = 1 } = {}) {
  extension(output, '.json')
  const image = `${output.slice(0, -5)}.png`
  check(!/[\\:?#%]/.test(basename(image)), 'Expected an atlas name without URI delimiters')
  check(Array.isArray(inputs) && inputs.length > 0, 'Atlas requires at least one PNG')
  check(Number.isInteger(size) && size > 0 && size <= 4096 && Number.isInteger(padding) && padding >= 0 && padding * 2 < size, 'Invalid atlas size or padding')
  const names = new Set()
  let area = 0
  let widest = 0
  const sprites = inputs.map((path) => {
    const filename = basename(path)
    check(!names.has(filename), `Duplicate atlas frame: ${filename}`)
    names.add(filename)
    const { width, height, rgba } = readPng(path)
    area += (width + padding * 2) * (height + padding * 2)
    widest = Math.max(widest, width + padding * 2)
    check(widest <= size && height + padding * 2 <= size && area <= size * size, `Atlas exceeds ${size} × ${size}`)
    return { filename, width, height, rgba }
  })
  sprites.sort((a, b) => b.height - a.height || b.width - a.width || (a.filename < b.filename ? -1 : 1))
  const limit = Math.max(widest, Math.ceil(Math.sqrt(area)))
  let { width, height } = place(sprites, limit, padding)
  if (height > size && limit < size) {
    ({ width, height } = place(sprites, size, padding))
  }
  check(height <= size, `Cannot fit sprites in a ${size} × ${size} atlas`)
  const data = Buffer.alloc(width * height * 4)
  const frames = sprites.map((sprite) => {
    copySprite(data, width, sprite, padding)
    return { filename: sprite.filename, frame: { x: sprite.x, y: sprite.y, w: sprite.width, h: sprite.height } }
  })
  const meta = { image: basename(image), size: { w: width, h: height } }
  const bytes = save([[image, pngjs.PNG.sync.write({ width, height, data })], [output, Buffer.from(JSON.stringify({ frames, meta }))]])
  return { output, bytes, image, width, height, frames: frames.length }
}
