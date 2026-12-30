import type { Sweep } from './rigidWorld'
import type { RotatingWorldOptions3D } from './rotatingWorld'
import type { Rotating } from './rotationTypes'
import { rotatingWorld } from './rotatingWorld'

const bins = 64

/** 主轴沿用原排序。另两轴按中心格建立位集，位序就是本轮求解顺序。 */
function denseSweep(cellSize: number): Sweep<Rotating> {
  if (!(cellSize > 0 && Number.isFinite(cellSize))) {
    throw new RangeError('Expected a finite positive cell size')
  }
  let words = 0
  let bits = new Uint32Array(0)
  // 留出窄相切触容差；超大体或无法可靠取整的坐标不参与该轴的剔除。
  const limit = cellSize * (0.5 - 1e-10)
  function bucket(body: Rotating, k: number) {
    const p = body.position[k]! / cellSize
    return body.extent[k]! <= limit && Math.abs(p) < 2 ** 40 ? Math.floor(p) & (bins - 1) : -1
  }
  function mark(base: number, key: number, index: number) {
    const offset = base + (index >>> 5)
    const bit = 1 << (index & 31)
    if (key < 0) {
      bits[offset + bins * words] |= bit
      return
    }
    bits[offset + key * words] |= bit
    bits[offset + ((key - 1) & (bins - 1)) * words] |= bit
    bits[offset + ((key + 1) & (bins - 1)) * words] |= bit
  }
  return (bodies, axis, margin, visit) => {
    const n = bodies.length
    if (n > words * 32) {
      words = Math.max(words * 2, Math.ceil(n / 32))
      bits = new Uint32Array((bins + 1) * 2 * words)
    }
    else {
      bits.fill(0)
    }
    const u = (axis + 1) % 3
    const v = (axis + 2) % 3
    const second = (bins + 1) * words
    const wide = bins * words
    for (let i = 0; i < n; i++) {
      const a = bodies[i]!
      mark(0, bucket(a, u), i)
      mark(second, bucket(a, v), i)
    }
    for (let i = 0; i + 1 < n; i++) {
      const a = bodies[i]!
      let x = bucket(a, u)
      let y = bucket(a, v)
      const end = a.high[axis]! + margin
      let next = i + 1
      while (next < n && bodies[next]!.low[axis]! <= end) {
        const word = next >>> 5
        const mx = x < 0 ? -1 : bits[x * words + word]! | bits[wide + word]!
        const my = y < 0 ? -1 : bits[second + y * words + word]! | bits[second + wide + word]!
        let mask = mx & my & (-1 << (next & 31))
        next = (word + 1) * 32
        while (mask) {
          const j = word * 32 + 31 - Math.clz32(mask & -mask)
          const b = bodies[j]
          if (!b || b.low[axis]! > end) {
            next = n
            break
          }
          mask &= mask - 1
          if (Math.abs(a.position[u]! - b.position[u]!) > (a.extent[u]! + b.extent[u]!) * (1 + 1e-12)
            || Math.abs(a.position[v]! - b.position[v]!) > (a.extent[v]! + b.extent[v]!) * (1 + 1e-12)) {
            continue
          }
          if (visit(a, b)) {
            // 位置修正可能把 B 推入后续物体的格子。旧位保留至轮末，只增加候选。
            mark(0, bucket(b, u), j)
            mark(second, bucket(b, v), j)
            const nx = bucket(a, u)
            const ny = bucket(a, v)
            if (nx !== x || ny !== y) {
              x = nx
              y = ny
              next = j + 1
              break
            }
          }
        }
      }
    }
  }
}

/** 密集旋转世界。cellSize 建议略大于常见盒体的空间对角线或球直径。 */
export function createDenseWorld3D(options: RotatingWorldOptions3D & { cellSize: number }) {
  return rotatingWorld(options, undefined, denseSweep(options.cellSize)).api
}
