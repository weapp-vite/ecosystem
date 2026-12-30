import type { ScreenRay } from '../../3d/matrices'
import type { XYZ } from '../../3d/rotationTypes'
import type { Camera3D } from '../../3d/types'
import type { SurfaceRayHit3D } from '../surfaces/ray'
import type { FaceHit, PickTransform } from './intersection'
import { writeScreenRay } from '../../3d/matrices'
import { checkCounts } from '../assets/mesh'
import { unitRay } from '../surfaces/ray'
import { intersect } from './intersection'

/** 单次查询使用的局部空间变形结果，顶点数和顺序不变。未提供变形法线时改用当前面法线。 */
export interface MeshPickFrame3D {
  positions: Float32Array
  normals?: Float32Array
}

/** 紧密排列的 XYZ 顶点、可选 XYZ 法线和 UV；无索引时依次每三个顶点组成一面。 */
export interface MeshPickGeometry3D extends MeshPickFrame3D {
  indices?: Uint16Array | Uint32Array
  uvs?: Float32Array
}

/** 射线沿世界距离的半开区间 [near, far)，默认 [0, +∞)。 */
export interface MeshRayOptions3D {
  near?: number
  far?: number
  frame?: MeshPickFrame3D
}

/** 世界空间交点、距离和朝向射线来向的单位法线。优先插值顶点法线，否则使用面法线。 */
export interface MeshPickHit3D extends SurfaceRayHit3D {
  /** 原始三角形三个顶点按绘制顺序的权重。 */
  barycentric: XYZ
  /** 按顶点权重插值，不裁剪到 [0, 1]；无 UV 属性时省略。 */
  uv?: [number, number]
}

export interface MeshPicker3D {
  /** 世界空间双面射线查询，方向无需归一化。返回最近命中，等距保留靠前的三角形。 */
  raycast: (origin: Readonly<XYZ>, direction: Readonly<XYZ>, options?: MeshRayOptions3D) => MeshPickHit3D | null
  /** 视口左上角为原点，使用绘制相机的近远裁剪面；返回的距离仍是到眼点的直线距离。 */
  pick: (x: number, y: number, width: number, height: number, camera?: Camera3D, frame?: MeshPickFrame3D) => MeshPickHit3D | null
}

function attribute(values: Float32Array, size: number) {
  if (!(values instanceof Float32Array) || values.length !== size || !values.every(Number.isFinite)) {
    throw new RangeError('Invalid mesh attribute')
  }
}

function validateFrame({ positions, normals }: MeshPickFrame3D, size: number) {
  attribute(positions, size)
  if (normals) {
    attribute(normals, size)
  }
}

/** 借用不可变的静态几何，缓存局部包围盒。每次读取 mesh 的最新变换；临时变形只对本次查询生效。 */
export function createMeshPicker3D(geometry: MeshPickGeometry3D, mesh: PickTransform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }): MeshPicker3D {
  const { positions, indices, uvs } = geometry
  const count = positions.length / 3
  checkCounts(count, indices?.length ?? count)
  validateFrame(geometry, positions.length)
  if (indices && (!(indices instanceof Uint16Array || indices instanceof Uint32Array) || indices.some(i => i >= count))) {
    throw new RangeError('Invalid mesh triangle index')
  }
  if (uvs) {
    attribute(uvs, count * 2)
  }
  const projection = new Float64Array(16)
  const model = new Float32Array(16)
  const local = new Float64Array(6)
  const unit: XYZ = [0, 0, 0]
  const ray: ScreenRay = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, near: 0, far: Infinity }
  const face: FaceHit = { triangle: 0, u: 0, v: 0, nx: 0, ny: 0, nz: 0, inverse: new Float64Array(9) }

  function query(frame?: MeshPickFrame3D): MeshPickHit3D | null {
    if (frame) {
      validateFrame(frame, positions.length)
    }
    const t = intersect(ray, mesh, geometry, model, local, ray.far, face, frame?.positions)
    if (t === ray.far) {
      return null
    }
    const { triangle, u, v, inverse } = face
    const w = 1 - u - v
    const i = triangle * 3
    const a = indices ? indices[i]! : i
    const b = indices ? indices[i + 1]! : i + 1
    const c = indices ? indices[i + 2]! : i + 2
    function interpolate(data: Float32Array, stride: number, offset: number) {
      return w * data[a * stride + offset]! + u * data[b * stride + offset]! + v * data[c * stride + offset]!
    }
    const normals = (frame ?? geometry).normals
    let { nx, ny, nz } = face
    if (normals) {
      const x = interpolate(normals, 3, 0)
      const y = interpolate(normals, 3, 1)
      const z = interpolate(normals, 3, 2)
      if (x || y || z) {
        nx = x
        ny = y
        nz = z
      }
    }
    // 法线乘模型矩阵的逆转置，镜像与非均匀缩放也保持垂直。
    const x = inverse[0]! * nx + inverse[3]! * ny + inverse[6]! * nz
    const y = inverse[1]! * nx + inverse[4]! * ny + inverse[7]! * nz
    const z = inverse[2]! * nx + inverse[5]! * ny + inverse[8]! * nz
    const { dx, dy, dz } = ray
    const scale = (dx * x + dy * y + dz * z > 0 ? -1 : 1) / Math.hypot(x, y, z)
    const hit: MeshPickHit3D = {
      triangle,
      distance: t * Math.hypot(dx, dy, dz),
      point: [ray.x + t * dx, ray.y + t * dy, ray.z + t * dz],
      normal: [x * scale, y * scale, z * scale],
      barycentric: [w, u, v],
    }
    if (uvs) {
      hit.uv = [interpolate(uvs, 2, 0), interpolate(uvs, 2, 1)]
    }
    return hit
  }

  return {
    raycast(origin, direction, options) {
      const near = options?.near ?? 0
      const far = options?.far ?? Infinity
      if (!(near >= 0 && near < far)) {
        throw new RangeError('Invalid mesh ray interval')
      }
      unitRay(unit, origin, direction, far)
      ray.x = origin[0]
      ray.y = origin[1]
      ray.z = origin[2]
      ray.dx = unit[0]
      ray.dy = unit[1]
      ray.dz = unit[2]
      ray.near = near
      ray.far = far
      return query(options?.frame)
    },
    pick(x, y, width, height, camera, frame) {
      if (!(width > 0 && height > 0 && Number.isFinite(width + height))) {
        throw new RangeError('Invalid spatial viewport')
      }
      if (!(x >= 0 && x < width && y >= 0 && y < height)) {
        return null
      }
      writeScreenRay(ray, projection, width, height, x, y, camera)
      return query(frame)
    },
  }
}
