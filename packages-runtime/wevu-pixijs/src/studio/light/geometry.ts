import type { PbrGeometry, PbrScene, PbrSpotLight } from '../light'
import { FOCAL_LENGTH, writeViewProjection } from '../../3d/matrices'

export function invalidPbr(message: string): never {
  throw new RangeError(message)
}

export interface Bounds {
  version: number | undefined
  x: number
  y: number
  z: number
  dx: number
  dy: number
  dz: number
}

function bounds({ positions, dynamicVersion }: PbrGeometry): Bounds {
  let x0 = Infinity
  let y0 = Infinity
  let z0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  let z1 = -Infinity
  for (let i = 0; i < positions.length; i += 3) {
    x0 = Math.min(x0, positions[i]!)
    x1 = Math.max(x1, positions[i]!)
    y0 = Math.min(y0, positions[i + 1]!)
    y1 = Math.max(y1, positions[i + 1]!)
    z0 = Math.min(z0, positions[i + 2]!)
    z1 = Math.max(z1, positions[i + 2]!)
  }
  return {
    version: dynamicVersion,
    x: (x0 + x1) / 2,
    y: (y0 + y1) / 2,
    z: (z0 + z1) / 2,
    dx: (x1 - x0) / 2,
    dy: (y1 - y0) / 2,
    dz: (z1 - z0) / 2,
  }
}

/** 按几何与姿态版本缓存包围盒；拓扑变化时和顶点缓冲一同释放。 */
export function createBoundsCache() {
  const cache = new WeakMap<PbrGeometry, Bounds>()
  return {
    get(geometry: PbrGeometry) {
      let box = cache.get(geometry)
      if (!box || box.version !== geometry.dynamicVersion) {
        box = bounds(geometry)
        cache.set(geometry, box)
      }
      return box
    },
    release: (geometry: PbrGeometry) => cache.delete(geometry),
  }
}

export function checkSpot(spot: PbrSpotLight) {
  const inner = spot.innerAngle ?? spot.angle * 0.8
  if (!(inner >= 0 && inner < spot.angle && spot.angle < Math.PI / 2)
    || Math.fround(Math.cos(inner)) <= Math.fround(Math.cos(spot.angle))) {
    invalidPbr('Spot light requires 0 <= innerAngle < angle < PI / 2')
  }
  return inner
}

/** 平行光的正交包围盒或聚光灯的圆锥视锥，共用相机在极点处的朝向约定。 */
export function writeShadowProjection(out: Float32Array, scene: Pick<PbrScene, 'directional' | 'spot' | 'shadow'>, shadow = scene.shadow!) {
  const spot = shadow.light === 'spot'
  const light = spot ? scene.spot : scene.directional
  if (!light) {
    invalidPbr(`Missing ${shadow.light} shadow light`)
  }
  writeViewProjection(out, 1, { position: [0, 0, 0], target: light.direction })
  let scale: number
  let depth: number
  let offset: number
  let center
  if (shadow.light === 'spot') {
    const { near = 0.1, far = 100 } = shadow
    if (!(near > 0 && near < far && Number.isFinite(far))) {
      invalidPbr('Invalid shadow near/far planes')
    }
    scale = 1 / (Math.tan(scene.spot!.angle) * FOCAL_LENGTH)
    depth = (far + near) / (far - near)
    offset = -2 * far * near / (far - near)
    center = scene.spot!.position
  }
  else {
    if (!(shadow.radius > 0 && Number.isFinite(shadow.radius))) {
      invalidPbr('Invalid directional shadow radius')
    }
    scale = 1 / (shadow.radius * FOCAL_LENGTH)
    depth = 1 / shadow.radius
    offset = 0
    center = shadow.center
  }
  for (let i = 0; i < 12; i += 4) {
    out[i] *= scale
    out[i + 1] *= scale
    out[i + 2] = depth * out[i + 3]
    if (!spot) {
      out[i + 3] = 0
    }
  }
  for (let i = 0; i < 4; i++) {
    out[12 + i] = -(out[i] * center[0] + out[i + 4] * center[1] + out[i + 8] * center[2])
  }
  out[14] += offset
  if (!spot) {
    out[15] = 1
  }
}

export function checkGeometry({ positions, normals, uvs, colors, tangents, indices }: PbrGeometry) {
  const count = positions.length / 3
  if (!Number.isInteger(count) || count < 3 || normals.length !== positions.length
    || (uvs && uvs.length !== count * 2) || (tangents && tangents.length !== count * 4)
    || (colors && colors.length !== positions.length && colors.length !== count * 4)
    || (indices?.length ?? count) % 3 || indices?.length === 0) {
    invalidPbr('Expected complete PBR triangles and matching attributes')
  }
  if (indices) {
    for (let i = 0; i < indices.length; i++) {
      if (indices[i] >= count) {
        invalidPbr('PBR vertex index out of range')
      }
    }
  }
}

/** 从 UV 的两个偏导恢复切线与手性；镜像接缝应拆点。退化 UV 选取垂直于法线的轴。 */
export function computePbrTangents(geometry: PbrGeometry): Float32Array {
  checkGeometry(geometry)
  const { positions: p, normals: n, uvs: uv, indices } = geometry
  if (!uv) {
    invalidPbr('PBR tangents require UVs')
  }
  const count = p.length / 3
  const t = new Float32Array(count * 4)
  const b = new Float32Array(p.length)
  const length = indices?.length ?? count
  for (let i = 0; i < length; i += 3) {
    const a = indices ? indices[i] : i
    const j = indices ? indices[i + 1] : i + 1
    const k = indices ? indices[i + 2] : i + 2
    const du = uv[2 * j] - uv[2 * a]
    const dv = uv[2 * j + 1] - uv[2 * a + 1]
    const eu = uv[2 * k] - uv[2 * a]
    const ev = uv[2 * k + 1] - uv[2 * a + 1]
    const det = du * ev - dv * eu
    if (det === 0) {
      continue
    }
    for (let axis = 0; axis < 3; axis++) {
      const d = p[j * 3 + axis] - p[a * 3 + axis]
      const e = p[k * 3 + axis] - p[a * 3 + axis]
      const tangent = (d * ev - e * dv) / det
      const bitangent = (e * du - d * eu) / det
      t[a * 4 + axis] += tangent
      t[j * 4 + axis] += tangent
      t[k * 4 + axis] += tangent
      b[a * 3 + axis] += bitangent
      b[j * 3 + axis] += bitangent
      b[k * 3 + axis] += bitangent
    }
  }
  for (let i = 0, j = 0; i < n.length; i += 3, j += 4) {
    const x = n[i]
    const y = n[i + 1]
    const z = n[i + 2]
    const dot = (x * t[j] + y * t[j + 1] + z * t[j + 2]) / (x * x + y * y + z * z)
    let tx = t[j] - dot * x
    let ty = t[j + 1] - dot * y
    let tz = t[j + 2] - dot * z
    if (tx === 0 && ty === 0 && tz === 0) {
      tx = Math.abs(z) > Math.abs(x) ? z : -y
      ty = Math.abs(z) > Math.abs(x) ? 0 : x
      tz = Math.abs(z) > Math.abs(x) ? -x : 0
    }
    const len = Math.hypot(tx, ty, tz)
    if (!(len > 0 && Number.isFinite(len))) {
      invalidPbr('Invalid PBR tangent basis')
    }
    t[j] = tx / len
    t[j + 1] = ty / len
    t[j + 2] = tz / len
    const sign = (y * tz - z * ty) * b[i] + (z * tx - x * tz) * b[i + 1] + (x * ty - y * tx) * b[i + 2]
    t[j + 3] = sign < 0 ? -1 : 1
  }
  return t
}
