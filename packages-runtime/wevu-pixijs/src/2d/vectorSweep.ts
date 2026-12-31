import type { SceneEmit2D } from './sceneFeature'

interface Edge {
  x0: number
  y0: number
  x1: number
  y1: number
  winding: number
  top: number
  bottom: number
}

function xAt(edge: Edge, y: number) {
  if (y === edge.y1) {
    return edge.x1
  }
  return edge.x0 + (edge.x1 - edge.x0) * ((y - edge.y0) / (edge.y1 - edge.y0))
}

// 在端点和交点处分带，带内边不换序。填充、描边均输出互不重叠的梯形，半透明交叉处只混合一次。
export class VectorSweep {
  private readonly pool: Edge[] = []
  private readonly edges: Edge[] = []
  private readonly levels: number[] = []
  private readonly active: Edge[] = []
  private readonly spans: number[] = []

  clear() {
    this.edges.length = this.levels.length = this.active.length = this.spans.length = 0
  }

  private edge(ax: number, ay: number, bx: number, by: number) {
    if (ay === by) {
      return
    }
    const i = this.edges.length
    const e = this.pool[i] ??= { x0: 0, y0: 0, x1: 0, y1: 0, winding: 0, top: 0, bottom: 0 }
    e.winding = ay < by ? 1 : -1
    e.x0 = ay < by ? ax : bx
    e.y0 = Math.min(ay, by)
    e.x1 = ay < by ? bx : ax
    e.y1 = Math.max(ay, by)
    this.edges.push(e)
    this.levels.push(ay, by)
  }

  fill(points: number[]) {
    if (points.length >= 6) {
      let j = points.length - 2
      for (let i = 0; i < points.length; i += 2) {
        this.edge(points[j]!, points[j + 1]!, points[i]!, points[i + 1]!)
        j = i
      }
    }
  }

  // 仅补外侧缺口；内侧由两条线段覆盖。保持与线段相同的绕向，超过 Canvas 默认斜接限制 10 时削平。
  private join(x: number, y: number, ax: number, ay: number, bx: number, by: number, r: number) {
    const cross = ax * by - ay * bx
    if (!cross) {
      return
    }
    const u = cross > 0 ? -ax : bx
    const v = cross > 0 ? -ay : by
    const s = cross > 0 ? -bx : ax
    const t = cross > 0 ? -by : ay
    const x0 = x + r * u
    const y0 = y + r * v
    const x1 = x + r * s
    const y1 = y + r * t
    this.edge(x, y, x0, y0)
    const d = 1 + ax * bx + ay * by
    if (d >= 2 / 100) {
      const mx = x + r * (u + s) / d
      const my = y + r * (v + t) / d
      this.edge(x0, y0, mx, my)
      this.edge(mx, my, x1, y1)
    }
    else {
      this.edge(x0, y0, x1, y1)
    }
    this.edge(x1, y1, x, y)
  }

  stroke(points: number[], closed: boolean, r: number) {
    let firstX = 0
    let firstY = 0
    let prevX = 0
    let prevY = 0
    let started = false
    const end = closed ? points.length + 2 : points.length
    for (let i = 2; i < end; i += 2) {
      const j = i === points.length ? 0 : i
      const x = points[i - 2]!
      const y = points[i - 1]!
      const x1 = points[j]!
      const y1 = points[j + 1]!
      const length = Math.hypot(x1 - x, y1 - y)
      if (!length) {
        continue
      }
      const nx = (y - y1) / length
      const ny = (x1 - x) / length
      if (started) {
        this.join(x, y, prevX, prevY, nx, ny, r)
      }
      else {
        firstX = nx
        firstY = ny
        started = true
      }
      prevX = nx
      prevY = ny
      const dx = r * nx
      const dy = r * ny
      this.edge(x + dx, y + dy, x - dx, y - dy)
      this.edge(x - dx, y - dy, x1 - dx, y1 - dy)
      this.edge(x1 - dx, y1 - dy, x1 + dx, y1 + dy)
      this.edge(x1 + dx, y1 + dy, x + dx, y + dy)
    }
    if (started && closed) {
      this.join(points[0]!, points[1]!, prevX, prevY, firstX, firstY, r)
    }
  }

  sweep(evenOdd: boolean) {
    const { edges, levels, active, spans } = this
    edges.sort((a, b) => a.y0 - b.y0)
    // 大量重叠、相交或锯齿边即使点数不大也可能产生平方级工作，分别限制求交、扫描和输出。
    let work = 524288
    for (let i = 0; i < edges.length; i++) {
      const a = edges[i]!
      for (let j = i + 1; j < edges.length; j++) {
        const b = edges[j]!
        if (b.y0 >= a.y1) {
          break
        }
        if (--work < 0) {
          throw new RangeError('Vector path exceeds intersection budget')
        }
        const end = Math.min(a.y1, b.y1)
        const d0 = xAt(a, b.y0) - b.x0
        const d1 = xAt(a, end) - xAt(b, end)
        if ((d0 < 0 && d1 > 0) || (d0 > 0 && d1 < 0)) {
          if (levels.length >= 98304) {
            throw new RangeError('Vector path exceeds intersection budget')
          }
          levels.push(b.y0 + (end - b.y0) * (d0 / (d0 - d1)))
        }
      }
    }
    levels.sort((a, b) => a - b)
    let next = 0
    for (let i = 1; i < levels.length; i++) {
      const top = levels[i - 1]!
      const bottom = levels[i]!
      if (bottom === top) {
        continue
      }
      while (next < edges.length && edges[next]!.y0 <= top) {
        active.push(edges[next++]!)
      }
      work -= active.length
      if (work < 0) {
        throw new RangeError('Vector path exceeds sweep budget')
      }
      let n = 0
      for (const e of active) {
        if (e.y1 > top) {
          e.top = xAt(e, top)
          e.bottom = xAt(e, bottom)
          active[n++] = e
        }
      }
      active.length = n
      active.sort((a, b) => (a.top + a.bottom) - (b.top + b.bottom))
      let winding = 0
      let left: Edge | undefined
      for (const e of active) {
        winding += e.winding
        if (evenOdd ? winding & 1 : winding) {
          left ??= e
        }
        else if (left) {
          if (e.top > left.top || e.bottom > left.bottom) {
            if (spans.length >= 16384 * 6) {
              throw new RangeError('Vector path exceeds geometry budget')
            }
            spans.push(top, bottom, left.top, Math.max(e.top, left.top), left.bottom, Math.max(e.bottom, left.bottom))
          }
          left = undefined
        }
      }
    }
    edges.length = levels.length = active.length = 0
    return spans.length
  }

  // 填充和描边均通过预算检查之后再提交，失败不留下半个节点。
  emit(emit: SceneEmit2D, vertices: Float64Array, fill: string | undefined, split: number, stroke?: string) {
    const { spans } = this
    for (let i = 0; i < spans.length; i += 6) {
      vertices[1] = vertices[5] = spans[i]!
      vertices[9] = vertices[13] = spans[i + 1]!
      vertices[0] = spans[i + 2]!
      vertices[4] = spans[i + 3]!
      vertices[12] = spans[i + 4]!
      vertices[8] = spans[i + 5]!
      const offset = vertices[0] === vertices[4] ? 4 : 0
      const end = vertices[8] === vertices[12] ? 12 : 16
      emit((i < split ? fill : stroke)!, vertices, offset, end - offset)
    }
  }
}
