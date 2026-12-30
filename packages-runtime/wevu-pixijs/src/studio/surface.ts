import type { Camera3D, Mesh3D } from '../3d/types'
import type { StudioMesh } from './assets/mesh'
import { multiplyLeft, writeModel, writeViewProjection } from '../3d/matrices'
import { checkCounts } from './assets/mesh'
import { createGlSurface } from './surface/gl'
import { createGpuSurface } from './surface/gpu'

export type MeshBackend = 'webgpu' | 'webgl2' | 'webgl'
export type SurfaceGeometry = StudioMesh & { normals: Float32Array }
export interface SurfaceCanvas {
  width: number
  height: number
  getContext: (name: string) => unknown
  ownerDocument?: { defaultView: Window | null } | null
}

/** 同一份索引几何和相机在不同宿主上绘制。画布由此实例独占，宽高取当前像素尺寸。 */
export interface MeshSurface3D extends Pick<Mesh3D, 'position' | 'rotation' | 'scale'> {
  readonly backend: MeshBackend
  color: [number, number, number]
  render: (camera?: Camera3D) => void
  dispose: () => void
}

function validate({ positions, normals, indices }: SurfaceGeometry) {
  const n = positions.length / 3
  checkCounts(n, indices.length)
  if (!(positions instanceof Float32Array) || !(normals instanceof Float32Array)
    || !(indices instanceof Uint16Array || indices instanceof Uint32Array)
    || positions.length !== normals.length || !positions.every(Number.isFinite) || !normals.every(Number.isFinite)) {
    throw new TypeError('Expected finite Float32 positions and normals, and unsigned triangle indices')
  }
  for (const index of indices) {
    if (index >= n) {
      throw new RangeError('Triangle references a missing vertex')
    }
  }
}

/** 自动选择 WebGPU、WebGL2、WebGL1。显式指定后端时不静默降级。 */
export async function createMeshSurface3D(canvas: SurfaceCanvas, geometry: SurfaceGeometry, backend: MeshBackend | 'auto' = 'auto'): Promise<MeshSurface3D> {
  validate(geometry)
  const data = new Float32Array(36)
  const clip = data.subarray(0, 16)
  const normal = data.subarray(16, 32)
  const tint = data.subarray(32)
  const projection = new Float32Array(16)
  const cache = new Float64Array(8)
  const gpu = (backend === 'auto' || backend === 'webgpu') ? await createGpuSurface(canvas, geometry, data, backend === 'auto') : undefined
  const driver = gpu ?? createGlSurface(canvas, geometry, backend, clip, normal, tint)
  let disposed = false
  const mesh: MeshSurface3D = {
    backend: driver.backend,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    color: [0.45, 0.9, 0.81],
    render(camera) {
      if (disposed) {
        throw new Error('Mesh surface has been disposed')
      }
      if (!canvas.width || !canvas.height) {
        return
      }
      writeViewProjection(projection, canvas.width / canvas.height, camera, undefined, cache)
      writeModel(clip, mesh)
      // 模型的逆转置为 R × S⁻¹，避免求一般矩阵逆及逐顶点除法。
      for (let i = 0; i < 3; i++) {
        const k = i * 4
        const scale = mesh.scale[i]
        if (!Number.isFinite(scale) || scale === 0) {
          throw new RangeError('Scale must be finite and non-zero')
        }
        const inverse = 1 / (scale * scale)
        normal[k] = clip[k] * inverse
        normal[k + 1] = clip[k + 1] * inverse
        normal[k + 2] = clip[k + 2] * inverse
        tint[i] = mesh.color[i]
      }
      multiplyLeft(clip, projection)
      driver.draw()
    },
    dispose() {
      if (!disposed) {
        disposed = true
        driver.dispose()
      }
    },
  }
  return mesh
}
