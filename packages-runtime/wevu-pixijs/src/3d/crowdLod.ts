import type { loadGltfCrowd } from './gltfCrowd'
import type { Camera3D } from './types'
import { writeViewProjection } from './matrices'

export interface CrowdLodOptions {
  /** 以角色原点为中心、覆盖所有动作的局部包围球半径。 */
  radius: number
  /** 切换到每两帧、每四帧求值的世界空间距离。 */
  medium: number
  far: number
  /** 切换距离两侧的滞回带宽，默认 0。 */
  hysteresis?: number
}

/** 视锥与动画频率调度。先 classify，再 advance，最后 pack；统计对象原地更新。 */
export function createCrowdLod(crowd: Awaited<ReturnType<typeof loadGltfCrowd>>, options: CrowdLodOptions) {
  const { radius, medium, far, hysteresis: h = 0 } = options
  if (!(radius > 0 && medium > h && h >= 0 && far > medium + 2 * h && Number.isFinite(radius + far))) {
    throw new RangeError('Invalid crowd bounds or LOD thresholds')
  }
  const actors = crowd.actors
  const count = crowd.capacity
  const mask = new Uint8Array(count)
  const levels = new Uint8Array(count)
  const force = new Uint8Array(count)
  const vp = new Float64Array(16)
  const planes = new Float64Array(24)
  const stats = { total: crowd.size, visible: 0, evaluated: 0, near: 0, medium: 0, far: 0, entered: 0 }
  let frame = 0
  const eye = [0, 0, 5] as const
  function classify(camera?: Camera3D, aspect = 1) {
    if (!Number.isFinite(aspect) || aspect <= 0) {
      throw new RangeError('Invalid viewport aspect')
    }
    writeViewProjection(vp, aspect, camera)
    for (let i = 0; i < 6; i++) {
      const row = i >> 1
      const sign = i % 2 ? -1 : 1
      const j = i * 4
      for (let k = 0; k < 4; k++) {
        planes[j + k] = vp[k * 4 + 3]! + sign * vp[k * 4 + row]!
      }
      const length = Math.hypot(planes[j]!, planes[j + 1]!, planes[j + 2]!)
      for (let k = j; k < j + 4; k++) {
        planes[k] = planes[k]! / length
      }
    }
    const origin = camera?.position ?? eye
    if (crowd.size < stats.total) {
      levels.fill(0, crowd.size, stats.total)
    }
    stats.total = crowd.size
    stats.near = stats.medium = stats.far = stats.entered = stats.visible = 0
    for (let i = 0; i < crowd.size; i++) {
      const actor = actors[i]!
      const [x, y, z] = actor.position
      const s = actor.scale
      const r = radius * Math.max(Math.abs(s[0]), Math.abs(s[1]), Math.abs(s[2]))
      let visible = actor.visible
      for (let p = 0; visible && p < 24; p += 4) {
        visible = x * planes[p]! + y * planes[p + 1]! + z * planes[p + 2]! + planes[p + 3]! >= -r - 1e-6
      }
      if (!visible) {
        mask[i] = 0
        levels[i] = 0
        continue
      }
      const dx = x - origin[0]
      const dy = y - origin[1]
      const dz = z - origin[2]
      const d = dx * dx + dy * dy + dz * dz
      const old = levels[i]!
      const a = medium + (old === 0 ? 0 : old === 1 ? h : -h)
      const b = far + (old === 0 ? 0 : old === 4 ? -h : h)
      const stride = d < a * a ? 1 : d < b * b ? 2 : 4
      if (!old) {
        stats.entered++
      }
      if (!old || stride < old) {
        force[i] = 1
      }
      mask[i] = 1
      levels[i] = stride
      stats.visible++
      if (stride === 1) {
        stats.near++
      }
      else if (stride === 2) {
        stats.medium++
      }
      else {
        stats.far++
      }
    }
    return stats
  }
  function advance(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < 0) {
      throw new RangeError('Invalid crowd delta')
    }
    stats.evaluated = 0
    for (let i = 0; i < crowd.size; i++) {
      const actor = actors[i]!
      const before = actor.poseRevision
      const evaluate = !!mask[i] && (!!force[i] || (frame + i) % levels[i]! === 0)
      actor.advance(seconds, evaluate)
      if (actor.poseRevision !== before) {
        stats.evaluated++
      }
      force[i] = 0
    }
    frame++
    return stats
  }
  return { classify, advance, stats, pack: () => crowd.pack(mask) }
}
