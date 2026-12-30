import type { Projection3D } from '@wevu/pixijs/3d'
import type { RigidFeedback3D } from '@wevu/pixijs/physics'

type Point = [number, number, number]
interface Trail {
  x: number
  y: number
  born: number
  slot: number
}

const tau = Math.PI * 2
const segments = 48
const circle = new Float32Array((segments + 1) * 2)
for (let i = 0; i <= segments; i++) {
  circle[i * 2] = Math.cos(i * tau / segments)
  circle[i * 2 + 1] = Math.sin(i * tau / segments)
}

export function triangles(width: number, quads: number) {
  const frame: RigidFeedback3D = { vertices: new Float32Array(24 * quads), used: 0, strength: 0 }
  const scale = 2 / width
  const unit = width / 360
  function vertex(x: number, y: number, color: number, alpha: number) {
    const v = frame.vertices
    v[frame.used++] = x * scale - 1
    v[frame.used++] = 1 - y * scale
    v[frame.used++] = color
    v[frame.used++] = alpha
  }
  function line(x: number, y: number, a: number, b: number, size: number, color: number, alpha: number) {
    const length = Math.hypot(x - a, y - b)
    if (!length) {
      return
    }
    const dx = (b - y) * size / length
    const dy = (x - a) * size / length
    vertex(x + dx, y + dy, color, alpha)
    vertex(x - dx, y - dy, color, alpha)
    vertex(a + dx, b + dy, color, alpha)
    vertex(a + dx, b + dy, color, alpha)
    vertex(x - dx, y - dy, color, alpha)
    vertex(a - dx, b - dy, color, alpha)
  }
  return { frame, line, vertex, unit }
}

/** 独立的八条边，取景框静止时不重写顶点，也不为粒子和轨迹预留内存。 */
export function denseLens() {
  const { frame, line, unit } = triangles(1, 8)
  const lens = { x: -1, y: -1, left: 0, top: 0.025, size: 0.36, zoom: 4 }
  frame.lens = lens
  function box(x: number, y: number, size: number) {
    const right = x + size
    const bottom = y + size
    line(x, y, right, y, unit, 0, 1)
    line(right, y, right, bottom, unit, 0, 1)
    line(right, bottom, x, bottom, unit, 0, 1)
    line(x, bottom, x, y, unit, 0, 1)
  }
  return (x: number, y: number) => {
    if (lens.x !== x || lens.y !== y) {
      frame.vertexVersion = (frame.vertexVersion ?? 0) + 1
      lens.x = x
      lens.y = y
      lens.left = x < 0.5 ? 1 - lens.top - lens.size : lens.top
      frame.used = 0
      // 源框和放大窗必须使用与 GPU 视口相同的归一化坐标。
      const source = lens.size / lens.zoom
      box(x - source / 2, y - source / 2, source)
      box(lens.left, lens.top, lens.size)
    }
    return frame
  }
}

/** 屏幕坐标与抓取平面共用正方形逻辑视口。只在交互页分配固定容量。 */
export function denseFeedback(width: number, projection: Projection3D) {
  // 单位为四边形：两组力场、四道冲击和 64 颗菱形粒子的最大并发量。
  const quads = 2 * (3 * segments + 16) + 4 * (2 * segments + 12) + 64 * 2
  const { frame, vertex, line, unit } = triangles(width, quads)
  const trail: Trail[] = Array.from({ length: 64 }, () => ({ x: 0, y: 0, born: -Infinity, slot: 0 }))
  const pulses = Array.from({ length: 4 }, () => ({ x: 0, y: 0, born: -Infinity, slot: 0 }))
  const position: Point = [0, 0, 0]
  const projected = { x: 0, y: 0, scale: 0 }
  let previous: Float32Array | undefined
  let current: Float32Array | undefined
  let expires = 0
  let particle = 0
  let pulse = 0
  let lastHit = -Infinity
  let now = 0
  let mix = 0
  function ring(x: number, y: number, radius: number, thickness: number, color: number, alpha: number) {
    const inner = Math.max(0, radius - thickness)
    for (let i = 0; i < segments * 2; i += 2) {
      const a = circle[i]!
      const b = circle[i + 1]!
      const c = circle[i + 2]!
      const d = circle[i + 3]!
      vertex(x + a * radius, y + b * radius, color, alpha)
      vertex(x + a * inner, y + b * inner, color, alpha)
      vertex(x + c * radius, y + d * radius, color, alpha)
      vertex(x + c * radius, y + d * radius, color, alpha)
      vertex(x + a * inner, y + b * inner, color, alpha)
      vertex(x + c * inner, y + d * inner, color, alpha)
    }
  }
  function spark(x: number, y: number, size: number, color: number, alpha: number) {
    vertex(x - size, y, color, 0)
    vertex(x, y - size, color, 0)
    vertex(x, y, color, alpha)
    vertex(x, y - size, color, 0)
    vertex(x + size, y, color, 0)
    vertex(x, y, color, alpha)
    vertex(x + size, y, color, 0)
    vertex(x, y + size, color, 0)
    vertex(x, y, color, alpha)
    vertex(x, y + size, color, 0)
    vertex(x - size, y, color, 0)
    vertex(x, y, color, alpha)
  }
  function project(id: number) {
    if (!current || !previous) {
      return null
    }
    for (let k = 0; k < 3; k++) {
      const i = id * 7 + k
      position[k] = previous[i]! + mix * (current[i]! - previous[i]!)
    }
    return projection.project(position, projected)
  }
  return {
    pose(data: Float32Array) {
      previous = current ?? data
      current = data
    },
    trace(slot: number, fromX: number, fromY: number, x: number, y: number, time: number) {
      const dx = x - fromX
      const dy = y - fromY
      const length = Math.hypot(dx, dy)
      if (length < unit) {
        return
      }
      expires = Math.max(expires, time + 360)
      const steps = Math.min(8, Math.ceil(length / (6 * unit)))
      for (let i = 0; i < steps; i++) {
        const t = trail[particle++ % trail.length]!
        const offset = (particle % 2 ? 1 : -1) * (3 + particle % 5) * unit / length
        t.x = fromX + dx * i / steps + dy * offset
        t.y = fromY + dy * i / steps - dx * offset
        t.born = time
        t.slot = slot
      }
    },
    burst(slot: number, id: number, time: number) {
      const p = project(id)
      if (p) {
        expires = Math.max(expires, time + 480)
        const t = pulses[pulse++ % pulses.length]!
        t.x = p.x
        t.y = p.y
        t.born = time
        t.slot = slot
      }
    },
    cancel(slot: number) {
      for (const t of trail) {
        if (t.slot === slot) {
          t.born = -Infinity
        }
      }
    },
    begin(time: number, alpha: number, mask?: ArrayBuffer) {
      frame.used = 0
      now = time
      mix = alpha
      if (mask) {
        frame.mask = new Uint8Array(mask)
        lastHit = now
      }
      frame.strength = Math.max(0, 1 - (now - lastHit) / 260)
      if (!frame.strength) {
        frame.mask = undefined
      }
      if (now >= expires) {
        return frame
      }
      for (const t of trail) {
        const age = (now - t.born) / 360
        if (age < 1) {
          spark(t.x, t.y - age * 6 * unit, (1 - age) * 6 * unit, t.slot, 1 - age * age)
        }
      }
      for (const t of pulses) {
        const age = (now - t.born) / 480
        if (age >= 1) {
          continue
        }
        const r = (6 + 44 * age * (2 - age)) * unit
        ring(t.x, t.y, r, 2 * unit, t.slot, 1 - age)
        ring(t.x, t.y, r * 0.75, unit, 2, (1 - age) * 0.75)
        for (let i = 0; i < 12; i++) {
          const dx = circle[i * 8]!
          const dy = circle[i * 8 + 1]!
          const offset = r + (i % 3) * 5 * unit
          const end = offset + 8 * (1 - age) * unit
          line(t.x + dx * offset, t.y + dy * offset, t.x + dx * end, t.y + dy * end, unit, t.slot, 1 - age)
        }
      }
      return frame
    },
    grip(slot: number, id: number, x: number, y: number, field: Point | undefined, start: number) {
      if (field) {
        const center = projection.project(field, projected)
        if (!center) {
          return
        }
        const radius = center.scale * 4
        ring(center.x, center.y, radius, 1.5 * unit, slot, 0.95)
        for (let i = 0; i < 2; i++) {
          const phase = ((now - start) / 850 + i / 2) % 1
          ring(center.x, center.y, radius + (1 - phase) * 32 * unit, unit * (1 + phase), slot, phase * 0.8)
        }
        for (let i = 0; i < 8; i++) {
          const angle = tau * i / 8 + (now - start) / 360
          const r = radius + (1 - ((now - start) / 600 + i / 8) % 1) * 26 * unit
          spark(center.x + r * Math.cos(angle), center.y + r * Math.sin(angle), unit * 4, 2, 0.95)
        }
        return
      }
      const p = project(id)
      if (!p) {
        return
      }
      line(x, y, p.x, p.y, 2.5 * unit, slot, 0.23)
      line(x, y, p.x, p.y, 0.85 * unit, slot, 1)
      ring(x, y, 11 * unit, 1.5 * unit, slot, 0.85)
      ring(p.x, p.y, 6 * unit, 2 * unit, slot, 1)
      spark(p.x, p.y, 4 * unit, 2, 1)
    },
  }
}
