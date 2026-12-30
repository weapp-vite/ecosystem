import type { XYZ } from '../../3d/rotationTypes'
import type { ConvexBody3D, Vector } from './geometry'
import { add, cross, difference, dot, set } from '../../3d/rigidMath'

export const tolerance = 1e-10

type Shape = Pick<ConvexBody3D, 'vertices' | 'edges' | 'normals' | 'radius'>

/** 复用窄相投影。每次读取当前几何和相对偏移；low、high 是第一体沿轴平移后仍接触的区间。 */
export function createAxisTest(a: Shape, b: Shape, offset: Vector, visit: (n: Vector, low: number, high: number) => boolean) {
  const axis: XYZ = [0, 0, 0]
  const radius = a.radius + b.radius

  function clip(n: Vector) {
    let minA = Infinity
    let maxA = -Infinity
    let minB = Infinity
    let maxB = -Infinity
    for (const v of a.vertices) {
      const p = dot(v, n)
      minA = Math.min(minA, p)
      maxA = Math.max(maxA, p)
    }
    for (const v of b.vertices) {
      const p = dot(v, n)
      minB = Math.min(minB, p)
      maxB = Math.max(maxB, p)
    }
    const shift = dot(offset, n)
    return visit(n, minB - maxA - shift - radius, maxB - minA - shift + radius)
  }

  function clipAxis() {
    const length = Math.sqrt(dot(axis, axis))
    if (length <= 1e-12) {
      return true
    }
    set(axis, axis[0] / length, axis[1] / length, axis[2] / length)
    return clip(axis)
  }

  // 胶囊的球端 / 凸包顶点到对方棱的连线；夹紧投影后也覆盖顶点对顶点。
  function clipFeatures(from: Shape, to: Shape, sign: number) {
    for (const vertex of from.vertices) {
      for (const edge of to.edges) {
        difference(axis, vertex, edge.start)
        add(axis, offset, sign)
        const along = Math.max(0, Math.min(edge.length, dot(axis, edge.direction)))
        add(axis, edge.direction, -along)
        if (!clipAxis()) {
          return false
        }
      }
    }
    return true
  }

  function fixed() {
    for (const n of a.normals) {
      if (!clip(n)) {
        return false
      }
    }
    for (const n of b.normals) {
      if (!clip(n)) {
        return false
      }
    }
    for (const u of a.edges) {
      for (const v of b.edges) {
        cross(axis, u.direction, v.direction)
        if (!clipAxis()) {
          return false
        }
      }
    }
    return true
  }

  return {
    fixed,
    rounded: () => clipFeatures(a, b, 1) && clipFeatures(b, a, -1),
  }
}
