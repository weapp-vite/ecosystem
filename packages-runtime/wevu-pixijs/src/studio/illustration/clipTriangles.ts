import type { Container2D } from '../../2d'

/** 将凹遮罩拆分为同向耳三角，裁切时插值 UV，不要求 stencil 或额外纹理。 */
export function createTriangleClipper() {
  const points = new Float64Array(256 * 2)
  const poly = new Uint16Array(256)
  const indices = new Uint16Array(3 * 254)
  const temp = { x: 0, y: 0 }
  let count = 0
  function cross(a: number, b: number, x: number, y: number) {
    return (points[b]! - points[a]!) * (y - points[a + 1]!) - (points[b + 1]! - points[a + 1]!) * (x - points[a]!)
  }
  function ear(a: number, b: number, c: number, n: number) {
    const turn = cross(a, b, points[c]!, points[c + 1]!)
    if (turn <= 0) {
      return turn === 0
    }
    for (let i = 0; i < n; i++) {
      const d = poly[i]!
      if (d !== a && d !== b && d !== c) {
        const x = points[d]!
        const y = points[d + 1]!
        if (cross(a, b, x, y) >= 0 && cross(b, c, x, y) >= 0 && cross(c, a, x, y) >= 0) {
          return false
        }
      }
    }
    indices[count++] = a
    indices[count++] = b
    indices[count++] = c
    return true
  }
  function prepare(root: Container2D, positions: Float32Array) {
    count = 0
    let n = positions.length / 2
    if (n < 3 || n > poly.length) {
      throw new RangeError('Invalid clipping polygon size')
    }
    let area = 0
    for (let i = 0; i < positions.length; i += 2) {
      root.toGlobal(positions[i]!, positions[i + 1]!, temp)
      points[i] = temp.x
      points[i + 1] = temp.y
      if (i >= 4) {
        area += cross(0, i - 2, temp.x, temp.y)
      }
    }
    if (!area) {
      return
    }
    for (let i = 0; i < n; i++) {
      poly[i] = (area > 0 ? i : n - 1 - i) * 2
    }
    while (n >= 3) {
      let i = 0
      while (i < n && !ear(poly[(i + n - 1) % n]!, poly[i]!, poly[(i + 1) % n]!, n)) {
        i++
      }
      if (i === n) {
        throw new RangeError('Self-intersecting clipping polygon')
      }
      poly.copyWithin(i, i + 1, n--)
    }
  }
  // 两个三角形的交集最多六个顶点，记录 XYUV。
  const input = new Float64Array(12)
  const first = new Float64Array(24)
  const second = new Float64Array(24)
  function cut(src: Float64Array, n: number, out: Float64Array, a: number, b: number) {
    let written = 0
    let prior = n - 4
    let d0 = cross(a, b, src[prior]!, src[prior + 1]!)
    for (let i = 0; i < n; i += 4) {
      const d1 = cross(a, b, src[i]!, src[i + 1]!)
      if ((d0 < 0 && d1 > 0) || (d0 > 0 && d1 < 0)) {
        const ratio = d0 / (d0 - d1)
        for (let j = 0; j < 4; j++) {
          out[written++] = src[prior + j]! + (src[i + j]! - src[prior + j]!) * ratio
        }
      }
      if (d1 >= 0) {
        for (let j = 0; j < 4; j++) {
          out[written++] = src[i + j]!
        }
      }
      prior = i
      d0 = d1
    }
    return written
  }
  function clip(vertex: (values: Float64Array, start: number) => void) {
    for (let i = 0; i < count; i += 3) {
      const a = indices[i]!
      const b = indices[i + 1]!
      const c = indices[i + 2]!
      let n = cut(input, 12, first, a, b)
      if (n >= 12) {
        n = cut(first, n, second, b, c)
        if (n >= 12) {
          n = cut(second, n, first, c, a)
          for (let j = 8; j < n; j += 4) {
            vertex(first, 0)
            vertex(first, j - 4)
            vertex(first, j)
          }
        }
      }
    }
  }
  return { prepare, input, clip }
}
