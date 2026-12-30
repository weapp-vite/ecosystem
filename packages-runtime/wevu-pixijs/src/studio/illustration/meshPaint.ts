import type { SpriteFrame2D } from '../../2d'
import type { RigMesh } from './deform'
import type { DrawableSlot, Region, RigImage } from './rig'
import { spriteFrameHeight, spriteFrameWidth } from '../../2d/spriteFrame'
import { spritePaint } from '../../2d/spritePaint'

/** 标准化 UV 以未裁边的原图为准。结果是打包图页的绝对像素坐标。 */
export function atlasPixels(uvs: Float32Array, frame: SpriteFrame2D, flip = false) {
  const out = new Float32Array(uvs.length)
  const width = frame.trim?.originalWidth ?? spriteFrameWidth(frame)
  const height = frame.trim?.originalHeight ?? spriteFrameHeight(frame)
  const ox = frame.trim?.offsetX ?? 0
  const oy = frame.trim?.offsetY ?? 0
  for (let i = 0; i < uvs.length; i += 2) {
    const u = (flip ? 1 - uvs[i]! : uvs[i]!) * width - ox
    const v = (flip ? 1 - uvs[i + 1]! : uvs[i + 1]!) * height - oy
    out[i] = frame.x + (frame.rotated ? frame.width - v : u)
    out[i + 1] = frame.y + (frame.rotated ? u : v)
  }
  return out
}

function inside(mesh: RigMesh, x: number, y: number) {
  const { triangles, positions: p } = mesh
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i]! * 2
    const b = triangles[i + 1]! * 2
    const c = triangles[i + 2]! * 2
    const bx = p[b]! - p[a]!
    const by = p[b + 1]! - p[a + 1]!
    const cx = p[c]! - p[a]!
    const cy = p[c + 1]! - p[a + 1]!
    const det = bx * cy - by * cx
    if (!det) {
      continue
    }
    const dx = x - p[a]!
    const dy = y - p[a + 1]!
    const u = (dx * cy - dy * cx) / det
    const v = (dy * bx - dx * by) / det
    if (u >= 0 && v >= 0 && u + v <= 1) {
      return true
    }
  }
  return false
}

/** 每个三角形的 UV 逆变换只计算一次。二维舞台和 WebGL 共享同一个蒙皮结果。 */
export function meshRegion(slot: DrawableSlot, source: RigImage, mesh: RigMesh): Region {
  const { frame, image } = source
  const { positions: p, triangles } = mesh
  const sprite = slot.node.sprite(image, { frame, visible: false })
  const pixels = atlasPixels(mesh.uvs, frame, source.halfTurn)
  const inverse = new Float64Array(triangles.length * 2)
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i]! * 2
    const b = triangles[i + 1]! * 2
    const c = triangles[i + 2]! * 2
    const u = pixels[b]! - pixels[a]!
    const v = pixels[b + 1]! - pixels[a + 1]!
    const s = pixels[c]! - pixels[a]!
    const t = pixels[c + 1]! - pixels[a + 1]!
    const det = u * t - v * s
    if (!det) {
      continue
    }
    const j = i * 2
    inverse[j] = t / det
    inverse[j + 1] = -v / det
    inverse[j + 2] = -s / det
    inverse[j + 3] = u / det
    inverse[j + 4] = pixels[a]!
    inverse[j + 5] = pixels[a + 1]!
  }
  sprite.hitArea = { contains: (x, y) => inside(mesh, x, y) }
  sprite[spritePaint] = (ctx) => {
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i]! * 2
      const b = triangles[i + 1]! * 2
      const c = triangles[i + 2]! * 2
      const x = p[a]!
      const y = p[a + 1]!
      const bx = p[b]! - x
      const by = p[b + 1]! - y
      const cx = p[c]! - x
      const cy = p[c + 1]! - y
      const j = i * 2
      const xx = bx * inverse[j]! + cx * inverse[j + 1]!
      const yx = by * inverse[j]! + cy * inverse[j + 1]!
      const xy = bx * inverse[j + 2]! + cx * inverse[j + 3]!
      const yy = by * inverse[j + 2]! + cy * inverse[j + 3]!
      if (!(xx * yy - xy * yx)) {
        continue
      }
      const tx = x - xx * inverse[j + 4]! - xy * inverse[j + 5]!
      const ty = y - yx * inverse[j + 4]! - yy * inverse[j + 5]!
      ctx.save()
      try {
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.lineTo(p[b]!, p[b + 1]!)
        ctx.lineTo(p[c]!, p[c + 1]!)
        ctx.closePath()
        ctx.clip()
        ctx.transform(xx, yx, xy, yy, tx, ty)
        ctx.drawImage(sprite.image as CanvasImageSource, frame.x, frame.y, frame.width, frame.height, frame.x, frame.y, frame.width, frame.height)
      }
      finally {
        ctx.restore()
        ctx.beginPath()
      }
    }
  }
  return { sprite, mesh, pixels }
}
