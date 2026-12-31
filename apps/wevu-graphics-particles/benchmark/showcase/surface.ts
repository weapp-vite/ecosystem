import type { SurfaceCanvas } from '@wevu/pixijs/studio/graphics'
import type { Showcase } from './contract'
import { createMeshPicker3D } from '@wevu/pixijs/studio/3d'
import { createMeshSurface3D } from '@wevu/pixijs/studio/graphics'

// 带六瓣径向波动的封闭螺旋管，切线、法线在建场时求值一次。
function coil() {
  const columns = 144
  const rows = 16
  const positions = new Float32Array(rows * columns * 3)
  const normals = new Float32Array(positions.length)
  const uvs = new Float32Array(rows * columns * 2)
  const indices = new Uint16Array(rows * columns * 6)
  let n = 0
  for (let i = 0; i < columns; i++) {
    const a = i * Math.PI * 2 / columns
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    const m = Math.cos(6 * a)
    const b = Math.sin(6 * a)
    const r = 1.12 + 0.27 * m
    const tx = -sa * r - ca * 1.62 * b
    const ty = ca * r - sa * 1.62 * b
    const tz = 2.1 * m
    const h = Math.hypot(tx, ty)
    const l = Math.hypot(h, tz)
    for (let j = 0; j < rows; j++) {
      const angle = j * Math.PI * 2 / rows
      const c = Math.cos(angle) / h
      const s = Math.sin(angle) / l
      const x = c * ty - s * tz * tx / h
      const y = -c * tx - s * tz * ty / h
      const z = s * h
      const v = i * rows + j
      positions[v * 3] = r * ca + 0.22 * x
      positions[v * 3 + 1] = r * sa + 0.22 * y
      positions[v * 3 + 2] = 0.35 * b + 0.22 * z
      normals[v * 3] = x
      normals[v * 3 + 1] = y
      normals[v * 3 + 2] = z
      // 沿局部 Z 轴投影到直径 3.22 的外接方框，闭环两侧共用顶点也没有 UV 接缝。
      uvs[v * 2] = 0.5 + positions[v * 3]! / 3.22
      uvs[v * 2 + 1] = 0.5 - positions[v * 3 + 1]! / 3.22
      const next = ((i + 1) % columns) * rows + j
      const delta = j + 1 < rows ? 1 : 1 - rows
      indices[n++] = v
      indices[n++] = next
      indices[n++] = v + delta
      indices[n++] = next
      indices[n++] = next + delta
      indices[n++] = v + delta
    }
  }
  return { positions, normals, indices, uvs }
}

export const surface: Showcase = {
  title: '六瓣星环 · 渲染后端',
  kind: 'webgl',
  actions: ['海蓝', '琥珀', '侧视'],
  async create(canvas) {
    const geometry = coil()
    const mesh = await createMeshSurface3D(canvas as unknown as SurfaceCanvas, geometry)
    const camera = { position: [0, 0, 3.35] as const }
    const picker = createMeshPicker3D(geometry, mesh)
    const summary = `${mesh.backend} · ${geometry.positions.length / 3} 顶点 · ${geometry.indices.length / 3} 三角形`
    const highlight: [number, number, number] = [1, 0.24, 0.58]
    let pending: [number, number] | undefined
    let selected = -1
    let status = summary
    const blue: [number, number, number] = [0.29, 0.95, 0.91]
    const gold: [number, number, number] = [1, 0.68, 0.24]
    return {
      pick(x: number, y: number) {
        pending = [x, y]
      },
      render(time, action) {
        mesh.rotation[0] = action === 2 ? 1.28 : 0.35 + Math.sin(time * 0.9) * 0.22
        mesh.rotation[1] = Math.sin(time * 0.73) * 0.43
        mesh.rotation[2] = time * 0.45
        if (pending) {
          const hit = picker.pick(pending[0], pending[1], canvas.width, canvas.height, camera)
          pending = undefined
          selected = hit ? action : -1
          status = hit ? `${mesh.backend} · 命中 #${hit.triangle} · UV ${hit.uv![0].toFixed(3)}, ${hit.uv![1].toFixed(3)}` : summary
        }
        if (selected !== action) {
          selected = -1
          status = summary
        }
        mesh.color = selected === action ? highlight : action === 1 ? gold : blue
        mesh.render(camera)
        return status
      },
      dispose: mesh.dispose,
    }
  },
}
