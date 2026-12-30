import type { PbrMesh } from '../light'
import type { SkyLight, SkyScene } from '../sky'
import { checkSpot, createBoundsCache } from '../light/geometry'
import { directionScale } from '../light/pass'

// 三个 vec4：位置与类型、辐射强度与内锥、传播方向与外锥。类型 0 表示空槽。
const stride = 12

/** 每帧归一化一次方向和锥角。逐物体只维护固定容量的候选队列，分数相同时沿用输入顺序。 */
export function createLightList(limit: number) {
  const cache = createBoundsCache()
  const result = new Float32Array(limit * stride)
  const scores = new Float64Array(limit)
  const indices = new Uint32Array(limit)
  let candidates = new Float32Array(0)
  let data = result
  let end = 0
  let pinned = false

  function add(light: SkyLight) {
    const i = end
    const { color } = light
    if (Math.min(...color) < 0 || !color.every(Number.isFinite)) {
      throw new RangeError('Invalid light color')
    }
    data[i + 4] = color[0]
    data[i + 5] = color[1]
    data[i + 6] = color[2]
    if (light.position) {
      const p = light.position
      if (!p.every(Number.isFinite)) {
        throw new RangeError('Invalid light position')
      }
      data[i] = p[0]
      data[i + 1] = p[1]
      data[i + 2] = p[2]
      data[i + 3] = 2
    }
    if (light.direction) {
      const d = light.direction
      const k = directionScale(d)
      data[i + 8] = d[0] * k
      data[i + 9] = d[1] * k
      data[i + 10] = d[2] * k
      data[i + 3] = 1
      if (light.position) {
        data[i + 3] = 3
        data[i + 7] = Math.cos(checkSpot(light))
        data[i + 11] = Math.cos(light.angle)
      }
    }
    end += stride
  }

  function prepare({ lights, directional, spot, shadow }: SkyScene) {
    end = 0
    const required = ((lights?.length ?? 0) + Number(!!directional) + Number(!!spot)) * stride
    if (required > result.length && required > candidates.length) {
      candidates = new Float32Array(Math.max(required, candidates.length * 2))
    }
    data = required <= result.length ? result : candidates
    pinned = !!shadow
    if (spot && shadow?.light === 'spot') {
      add(spot)
    }
    if (directional) {
      add(directional)
    }
    if (spot && shadow?.light !== 'spot') {
      add(spot)
    }
    if (lights) {
      for (let i = 0; i < lights.length; i++) {
        add(lights[i]!)
      }
    }
    // 未超出预算时直接整帧共享，无需计算包围球或逐网格上传。
    if (data === result) {
      return result.fill(0, end)
    }
  }

  function select({ geometry, scale }: PbrMesh, model: Float32Array) {
    const { x, y, z, dx, dy, dz } = cache.get(geometry)
    const cx = model[0]! * x + model[4]! * y + model[8]! * z + model[12]!
    const cy = model[1]! * x + model[5]! * y + model[9]! * z + model[13]!
    const cz = model[2]! * x + model[6]! * y + model[10]! * z + model[14]!
    const radius = Math.hypot(dx * scale[0], dy * scale[1], dz * scale[2])
    let count = 0
    for (let i = 0; i < end; i += stride) {
      let score = Math.max(data[i + 4]!, data[i + 5]!, data[i + 6]!)
      const kind = data[i + 3]!
      if (i === 0 && pinned) {
        score = Infinity
      }
      else if (kind > 1) {
        const px = cx - data[i]!
        const py = cy - data[i + 1]!
        const pz = cz - data[i + 2]!
        const d2 = px * px + py * py + pz * pz
        score /= Math.max(0.0001, d2)
        if (kind === 3 && d2 > radius * radius) {
          // 用包围球对灯轴的最小夹角，保留只照到物体边缘的聚光灯。
          const axial = px * data[i + 8]! + py * data[i + 9]! + pz * data[i + 10]!
          const tangent = Math.sqrt(d2 - radius * radius)
          if (axial < tangent) {
            const cosine = (axial * tangent + radius * Math.sqrt(Math.max(0, d2 - axial * axial))) / d2
            const outer = data[i + 11]!
            const t = Math.max(0, Math.min(1, (cosine - outer) / (data[i + 7]! - outer)))
            score *= t * t * (3 - 2 * t)
          }
        }
      }
      if (score <= 0 || (count === limit && score <= scores[limit - 1]!)) {
        continue
      }
      let j = Math.min(count, limit - 1)
      while (j > 0 && scores[j - 1]! < score) {
        scores[j] = scores[j - 1]!
        indices[j] = indices[j - 1]!
        j--
      }
      scores[j] = score
      indices[j] = i
      count = Math.min(limit, count + 1)
    }
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < stride; j++) {
        result[i * stride + j] = data[indices[i]! + j]!
      }
    }
    result.fill(0, count * stride)
    return result
  }
  return { prepare, select, release: cache.release }
}
