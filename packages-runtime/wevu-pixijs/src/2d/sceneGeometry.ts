import type { ClipRect2D, Node2D } from './index'
import type { SpriteRegion } from './spriteBatch'

export interface World2D {
  a: number
  b: number
  c: number
  d: number
  x: number
  y: number
  alpha: number
  blend: GlobalCompositeOperation
  clip: Clip | undefined
}

// 保留父级非等比缩放与子级旋转产生的剪切，不把结果分解回角度和宽高。
export function composeWorld(node: Node2D, out: World2D, parent: World2D) {
  const cos = node.rotation ? Math.cos(node.rotation) : 1
  const sin = node.rotation ? Math.sin(node.rotation) : 0
  out.a = (parent.a * cos + parent.c * sin) * node.scaleX
  out.b = (parent.b * cos + parent.d * sin) * node.scaleX
  out.c = (parent.c * cos - parent.a * sin) * node.scaleY
  out.d = (parent.d * cos - parent.b * sin) * node.scaleY
  const px = Number.isFinite(node.pivotX) ? node.pivotX! : 0
  const py = Number.isFinite(node.pivotY) ? node.pivotY! : 0
  out.x = parent.x + node.x * parent.a + node.y * parent.c - out.a * px - out.c * py
  out.y = parent.y + node.x * parent.b + node.y * parent.d - out.b * px - out.d * py
  out.alpha = parent.alpha * Math.min(node.alpha, 1)
  out.blend = node.blendMode ?? parent.blend
  out.clip = parent.clip
}

export class Clip {
  parent: Clip | undefined
  readonly edges = new Float64Array(12)
  x = 0
  y = 0
  width = 0
  height = 0

  update(world: World2D, rect: ClipRect2D, changed: boolean) {
    const { x = 0, y = 0, width, height } = rect
    this.parent = world.clip
    world.clip = this
    if (!changed && this.x === x && this.y === y && this.width === width && this.height === height) {
      return false
    }
    this.x = x
    this.y = y
    this.width = width
    this.height = height
    const { a, b, c, d } = world
    const determinant = a * d - b * c
    const sign = determinant > 0 ? 1 : -1
    // 由逆矩阵两行生成四个有向半平面；负宽高和镜像同样有效。
    const set = (i: number, dx: number, dy: number, boundary: number) => {
      this.edges[i] = dx * sign
      this.edges[i + 1] = dy * sign
      this.edges[i + 2] = -(dx * world.x + dy * world.y + determinant * boundary) * sign
    }
    set(0, d, -c, Math.min(x, x + width))
    set(3, -d, c, -Math.max(x, x + width))
    set(6, -b, a, Math.min(y, y + height))
    set(9, b, -a, -Math.max(y, y + height))
    return true
  }
}

// Sutherland–Hodgman 逐边裁剪，交点同时插值 UV。暂存数组由同一场景顺序复用。
function clipEdge(points: number[], scratch: number[], a: number, b: number, c: number) {
  const n = points.length
  let j = n - 4
  let previous = a * points[j]! + b * points[j + 1]! + c
  let written = 0
  for (let i = 0; i < n; i += 4) {
    const d = a * points[i]! + b * points[i + 1]! + c
    if ((d < 0) !== (previous < 0)) {
      const f = previous / (previous - d)
      for (let k = 0; k < 4; k++) {
        scratch[written++] = points[j + k]! * (1 - f) + points[i + k]! * f
      }
    }
    if (d >= 0) {
      for (let k = 0; k < 4; k++) {
        scratch[written++] = points[i + k]!
      }
    }
    j = i
    previous = d
  }
  points.length = written
  for (let i = 0; i < written; i++) {
    points[i] = scratch[i]!
  }
}

function finish(points: number[], scratch: number[], world: World2D, width: number, height: number, x0: number, x1: number, y0: number, y1: number) {
  if (!(x1 > 0 && x0 < width && y1 > 0 && y0 < height)) {
    points.length = 0
    return
  }
  for (let clip = world.clip; clip; clip = clip.parent) {
    const e = clip.edges
    for (let i = 0; i < 12 && points.length; i += 3) {
      clipEdge(points, scratch, e[i]!, e[i + 1]!, e[i + 2]!)
    }
  }
}

export function projectQuad(points: number[], scratch: number[], world: World2D, rect: SpriteRegion, w: number, h: number, ax: number, ay: number, width: number, height: number) {
  const left = (rect.left - ax) * w
  const top = (rect.top - ay) * h
  const right = left + rect.spanX * w
  const bottom = top + rect.spanY * h
  const { a, b, c, d } = world
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  points.length = 16
  for (let i = 0; i < 4; i++) {
    const r = i === 1 || i === 2
    const low = i >= 2
    const u = r ? right : left
    const v = low ? bottom : top
    const x = a * u + c * v + world.x
    const y = b * u + d * v + world.y
    points[i * 4] = x
    points[i * 4 + 1] = y
    points[i * 4 + 2] = (rect.rotated ? !low : r) ? rect.u1 : rect.u0
    points[i * 4 + 3] = (rect.rotated ? r : low) ? rect.v1 : rect.v0
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
  }
  finish(points, scratch, world, width, height, x0, x1, y0, y1)
}

export function projectPolygon(points: number[], scratch: number[], world: World2D, local: number[], width: number, height: number) {
  const { a, b, c, d } = world
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  points.length = local.length
  for (let i = 0; i < local.length; i += 4) {
    const x = a * local[i]! + c * local[i + 1]! + world.x
    const y = b * local[i]! + d * local[i + 1]! + world.y
    points[i] = x
    points[i + 1] = y
    points[i + 2] = local[i + 2]!
    points[i + 3] = local[i + 3]!
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
  }
  finish(points, scratch, world, width, height, x0, x1, y0, y1)
}
