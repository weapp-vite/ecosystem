import type { PbrGeometry } from '../light'
import type { SpatialShape } from './model'
import { BOX_FACES } from '../../3d/geometry'

export type Geometry = PbrGeometry & { indices: Uint16Array }

// 选框的八个角各由三根细杆组成，合并为一次绘制，随物体一起旋转。
function boxes(marker: boolean): Geometry {
  const count = marker ? 24 : 1
  const positions = new Float32Array(count * 24 * 3)
  const normals = new Float32Array(positions.length)
  const indices = new Uint16Array(count * 36)
  let vertex = 0
  let offset = 0
  for (let i = 0; i < count; i++) {
    const corner = Math.floor(i / 3)
    for (let face = 0; face < BOX_FACES.length; face++) {
      const normal = face < 2 ? 2 : face < 4 ? 0 : 1
      const start = vertex
      for (let j = 0; j < 4; j++) {
        const bits = BOX_FACES[face]![j]!
        for (let axis = 0; axis < 3; axis++) {
          const sign = bits & (1 << axis) ? 1 : -1
          const side = corner & (1 << axis) ? 1 : -1
          const half = axis === i % 3 ? 0.081 : 0.012
          positions[vertex * 3 + axis] = marker ? side * (0.57 - half) + sign * half : 0.5 * sign
        }
        normals[vertex * 3 + normal] = face % 2 ? -1 : 1
        vertex++
      }
      indices[offset++] = start
      indices[offset++] = start + 1
      indices[offset++] = start + 2
      indices[offset++] = start
      indices[offset++] = start + 2
      indices[offset++] = start + 3
    }
  }
  return { positions, normals, indices }
}

function revolve(shape: 'ring' | 'sphere' | 'cylinder'): Geometry {
  const ring = shape === 'ring'
  const cylinder = shape === 'cylinder'
  const columns = ring ? 64 : 40
  const rows = ring ? 14 : cylinder ? 5 : 24
  const positions = new Float32Array(columns * (rows + 1) * 3)
  const normals = new Float32Array(positions.length)
  const indices = new Uint16Array(columns * (cylinder ? 3 : rows) * 6)
  let k = 0
  for (let row = 0; row <= rows; row++) {
    const t = ring ? row * Math.PI * 2 / rows : (row / rows - 0.5) * Math.PI
    const cap = cylinder && (row < 2 || row > 3)
    const side = row < 3 ? -1 : 1
    const radial = cylinder ? Number(!cap) : Math.cos(t)
    const axial = cylinder ? Number(cap) * side : Math.sin(t)
    const radius = ring ? 0.44 + 0.06 * radial : cylinder ? Number(row > 0 && row < rows) / 2 : radial / 2
    const height = ring ? 0.06 * axial : cylinder ? side / 2 : axial / 2
    for (let col = 0; col < columns; col++) {
      const angle = col * Math.PI * 2 / columns
      const c = Math.cos(angle)
      const s = Math.sin(angle)
      const i = row * columns + col
      positions[i * 3] = radius * c
      positions[i * 3 + 1] = ring ? radius * s : height
      positions[i * 3 + 2] = ring ? height : radius * s
      normals[i * 3] = radial * c
      normals[i * 3 + 1] = ring ? radial * s : axial
      normals[i * 3 + 2] = ring ? axial : radial * s
      // 圆柱棱线两侧法线不连续，重合的顶点不连面。
      if (row !== rows && !(cylinder && (row === 1 || row === 3))) {
        const j = col + 1 === columns ? i + 1 - columns : i + 1
        indices[k++] = i
        indices[k++] = i + columns
        indices[k++] = j
        indices[k++] = j
        indices[k++] = i + columns
        indices[k++] = j + columns
      }
    }
  }
  return { positions, normals, indices }
}

export function createShapeLibrary() {
  const cache: Partial<Record<SpatialShape | 'marker', Geometry>> = {}
  return (shape: SpatialShape | 'marker') => cache[shape] ??= shape === 'box' || shape === 'marker' ? boxes(shape === 'marker') : revolve(shape)
}
