import type { SceneEmit2D, SceneFeature2D } from './sceneFeature'
import type { SpriteSlice2D } from './spriteSlice'
import type { VectorPath2D } from './vectorPath'
import { sourceImageHeight, sourceImageWidth } from '../imageSize'
import { Path2DNode, Polygon2D, Rect2D, Sprite2D } from './index'
import { region } from './spriteBatch'
import { spritePaint } from './spritePaint'
import { drawSlicedSprite } from './spriteSlice'
import { arcSteps, checkPoint, pointLimit, RecordedPath } from './vectorPath'
import { VectorSweep } from './vectorSweep'

export type { VectorPath2D } from './vectorPath'

/** 记录可交给 stage.path 的路径。曲线在局部坐标中离散化，每条路径至多保留 4096 个点。 */
export function createVectorPath2D(): VectorPath2D {
  return new RecordedPath()
}

function solid(style: unknown): style is string {
  return typeof style === 'string' && /^#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})$/i.test(style)
}

function rounded(node: Rect2D, vertices: number[], emit: SceneEmit2D) {
  const { width, height, cornerRadius } = node
  checkPoint(width, height)
  if (!width || !height) {
    return
  }
  const r = cornerRadius && cornerRadius > 0 && Number.isFinite(cornerRadius)
    ? Math.min(Math.abs(width) / 2, Math.abs(height) / 2, cornerRadius)
    : 0
  const steps = arcSteps(r, Math.PI / 2)
  if ((steps + 1) * 4 > pointLimit) {
    throw new RangeError('Rounded rectangle exceeds point limit')
  }
  const left = Math.min(0, width) + r
  const right = Math.max(0, width) - r
  const top = Math.min(0, height) + r
  const bottom = Math.max(0, height) - r
  vertices.length = 0
  for (let corner = 0; corner < 4; corner++) {
    const x = corner < 2 ? right : left
    const y = corner === 0 || corner === 3 ? top : bottom
    const flat = corner % 2 ? left === right : top === bottom
    const last = r ? steps - Number(flat) : 0
    for (let j = 0; j <= last; j++) {
      const t = j * Math.PI / (2 * steps)
      const u = j === steps ? r : r * Math.sin(t)
      const v = j === steps ? 0 : r * Math.cos(t)
      const dx = corner === 0 ? u : corner === 1 ? v : corner === 2 ? -u : -v
      const dy = corner === 0 ? -v : corner === 1 ? u : corner === 2 ? v : -u
      vertices.push(x + dx, y + dy, 0.5, 0.5)
    }
  }
  emit(node.color, vertices)
}

function sliced(node: Sprite2D, slice: SpriteSlice2D, vertices: number[], emit: SceneEmit2D) {
  const { image, frame } = node
  const iw = sourceImageWidth(image)
  const ih = sourceImageHeight(image)
  if (!(iw > 0 && ih > 0)) {
    return
  }
  const rect = frame && region(frame, iw, ih, 0)
  const width = node.width ?? rect?.width ?? iw
  const height = node.height ?? rect?.height ?? ih
  if (!(width > 0 && height > 0)) {
    return
  }
  const left = -node.anchorX * width
  const top = -node.anchorY * height
  checkPoint(left, top)
  checkPoint(left + width, top + height)
  let a = 1
  let b = 0
  let c = 0
  let d = 1
  let tx = 0
  let ty = 0
  drawSlicedSprite({
    transform(m00, m10, m01, m11, x, y) {
      a = m00
      b = m10
      c = m01
      d = m11
      tx = x
      ty = y
    },
    drawImage(_, sx, sy, sw, sh, dx, dy, dw, dh) {
      for (let i = 0; i < 4; i++) {
        const right = i === 1 || i === 2
        const low = i >= 2
        const x = right ? dx + dw : dx
        const y = low ? dy + dh : dy
        vertices[i * 4] = x * a + y * c + tx
        vertices[i * 4 + 1] = x * b + y * d + ty
        vertices[i * 4 + 2] = (right ? sx + sw : sx) / iw
        vertices[i * 4 + 3] = (low ? sy + sh : sy) / ih
      }
      emit(image, vertices)
    },
  }, image, frame, slice, left, top, width, height, iw, ih)
}

/** 按需接入 WebGL 场景。原生路径、非十六进制颜色及自定义绘制仍交给宿主；复杂度超限抛出 RangeError。 */
export function createVectorFeature2D(): SceneFeature2D {
  const sweep = new VectorSweep()
  const quad = new Float64Array(16).fill(0.5)
  const corners: number[] = []
  const tile: number[] = []
  return {
    build(node, emit) {
      if (node instanceof Sprite2D && node.slice && !node[spritePaint]) {
        sliced(node, node.slice, tile, emit)
        return true
      }
      if (node instanceof Rect2D && node.cornerRadius && solid(node.color)) {
        rounded(node, corners, emit)
        return true
      }
      if (node instanceof Polygon2D && solid(node.color)) {
        const { points } = node
        if (points.length < 6 || points.length % 2) {
          return true
        }
        if (points.length > pointLimit * 2) {
          throw new RangeError('Polygon exceeds point limit')
        }
        for (let i = 0; i < points.length; i += 2) {
          checkPoint(points[i]!, points[i + 1]!)
        }
        sweep.clear()
        sweep.fill(points)
        sweep.emit(emit, quad, node.color, sweep.sweep(false))
        return true
      }
      if (!(node instanceof Path2DNode && node.path instanceof RecordedPath)) {
        return false
      }
      const { fill, stroke, lineWidth = 1 } = node
      if ((fill !== undefined && !solid(fill)) || (stroke !== undefined && !solid(stroke))) {
        return false
      }
      const { contours } = node.path
      sweep.clear()
      let split = 0
      if (fill) {
        for (const { points } of contours) {
          sweep.fill(points)
        }
        split = sweep.sweep(node.fillRule === 'evenodd')
      }
      if (stroke) {
        const radius = lineWidth > 0 && Number.isFinite(lineWidth) ? lineWidth / 2 : 0.5
        checkPoint(radius, radius)
        for (const { points, closed } of contours) {
          sweep.stroke(points, closed, radius)
        }
        sweep.sweep(false)
      }
      sweep.emit(emit, quad, fill, split, stroke)
      return true
    },
  }
}
