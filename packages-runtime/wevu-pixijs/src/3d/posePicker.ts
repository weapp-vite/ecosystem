import type { Camera3D } from './types'
import { FAR, FOCAL_LENGTH, NEAR, writeScreenRay, writeViewProjection } from './matrices'

function rotation(out: Float64Array, a: Float32Array, b: Float32Array, k: number, mix: number) {
  let dot = 0
  for (let j = k; j < k + 4; j++) {
    dot += a[j]! * b[j]!
  }
  const weight = dot < 0 ? -mix : mix
  const x = (1 - mix) * a[k]! + weight * b[k]!
  const y = (1 - mix) * a[k + 1]! + weight * b[k + 1]!
  const z = (1 - mix) * a[k + 2]! + weight * b[k + 2]!
  const w = (1 - mix) * a[k + 3]! + weight * b[k + 3]!
  const s = 2 / (x * x + y * y + z * z + w * w)
  out[0] = 1 - s * (y * y + z * z)
  out[1] = s * (x * y + w * z)
  out[2] = s * (x * z - w * y)
  out[3] = s * (x * y - w * z)
  out[4] = 1 - s * (x * x + z * z)
  out[5] = s * (y * z + w * x)
  out[6] = s * (x * z + w * y)
  out[7] = s * (y * z - w * x)
  out[8] = 1 - s * (x * x + y * y)
}

/** 固定相机的屏幕网格。按当前绘制的插值姿态拾取最近球面或旋转盒面。 */
export function createPosePicker3D(width: number, height: number, camera: Camera3D, shapes: Float32Array) {
  if (!(width > 0 && height > 0 && Number.isFinite(width + height)) || shapes.length % 4) {
    throw new RangeError('Invalid picking viewport or shapes')
  }
  const vp = new Float64Array(16)
  const scratch = new Float64Array(16)
  const view: Camera3D = { position: [...camera.position ?? [0, 0, 5]], target: [...camera.target ?? [0, 0, 0]] }
  writeViewProjection(vp, width / height, view)
  const count = shapes.length / 4
  const radii = new Float64Array(count)
  for (let i = 0; i < count; i++) {
    const k = i * 4
    const x = shapes[k]!
    const y = shapes[k + 1]!
    const z = shapes[k + 2]!
    if (!(x > 0 && y > 0 && z > 0 && Number.isFinite(x + y + z))) {
      throw new RangeError('Invalid shape dimensions')
    }
    radii[i] = shapes[k + 3] ? x : Math.hypot(x, y, z)
  }
  const side = 96
  const heads = new Int32Array(side * side)
  const next = new Int32Array(count)
  const axes = new Float64Array(9)
  let reach = 0
  const padScale = (FOCAL_LENGTH * Math.max(1, height / width) + 1) / 2
  let prev: Float32Array | undefined
  let pose: Float32Array | undefined
  let mix = 1
  const cell = (n: number) => Math.min(side - 1, Math.max(0, Math.floor(n * side)))
  function rebuild(a: Float32Array, b: Float32Array) {
    heads.fill(-1)
    reach = 0
    // 每个中心只登记一次。外接球在两轴的保守投影决定查询半径，越界中心夹到边缘格。
    for (let i = 0; i < count; i++) {
      const k = i * 7
      const dx = (b[k]! - a[k]!) * 0.5
      const dy = (b[k + 1]! - a[k + 1]!) * 0.5
      const dz = (b[k + 2]! - a[k + 2]!) * 0.5
      const x = a[k]! + dx
      const y = a[k + 1]! + dy
      const z = a[k + 2]! + dz
      const depth = vp[3]! * x + vp[7]! * y + vp[11]! * z + vp[15]!
      // 覆盖整个插值区间，触摸事件只需扫描相交格，不必遍历所有实例。
      const r = radii[i]! + Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (depth + r < NEAR || depth - r > FAR) {
        continue
      }
      const u = depth > r ? (vp[0]! * x + vp[8]! * z + vp[12]!) / depth : 0
      const v = depth > r ? (vp[1]! * x + vp[5]! * y + vp[9]! * z + vp[13]!) / depth : 0
      const pad = depth > r ? r * padScale / depth : 1
      reach = Math.max(reach, pad)
      const slot = cell((1 - v) / 2) * side + cell((1 + u) / 2)
      next[i] = heads[slot]!
      heads[slot] = i
    }
  }
  return {
    update(data: Float32Array) {
      if (data.length !== count * 7) {
        throw new RangeError('Invalid pose length')
      }
      prev = pose ?? data
      pose = data
      rebuild(prev, pose)
    },
    display(alpha: number) {
      if (!(alpha >= 0 && alpha <= 1)) {
        throw new RangeError('Invalid picking interpolation')
      }
      mix = alpha
    },
    /** 仅拾取插值质心在剖切面内的完整刚体，与批绘使用相同判据。 */
    pick(x: number, y: number, cutX = Infinity) {
      const a = prev
      const b = pose
      if (!a || !b || !(x >= 0 && y >= 0 && x < width && y < height)) {
        return null
      }
      const ray = writeScreenRay(undefined, scratch, width, height, x, y, view)
      const len = ray.dx ** 2 + ray.dy ** 2 + ray.dz ** 2
      let best = FAR
      let id = -1
      let tested = 0
      const maxX = cell(x / width + reach)
      const maxY = cell(y / height + reach)
      for (let row = cell(y / height - reach); row <= maxY; row++) {
        for (let col = cell(x / width - reach); col <= maxX; col++) {
          for (let i = heads[row * side + col]!; i >= 0; i = next[i]!) {
            tested++
            const k = 7 * i
            const centerX = a[k]! + mix * (b[k]! - a[k]!)
            if (centerX > cutX) {
              continue
            }
            const ox = ray.x - centerX
            const oy = ray.y - (a[k + 1]! + mix * (b[k + 1]! - a[k + 1]!))
            const oz = ray.z - (a[k + 2]! + mix * (b[k + 2]! - a[k + 2]!))
            const dot = ox * ray.dx + oy * ray.dy + oz * ray.dz
            const disc = dot * dot - len * (ox * ox + oy * oy + oz * oz - radii[i]! ** 2)
            if (disc < 0) {
              continue
            }
            const root = Math.sqrt(disc)
            let enter = (-dot - root) / len
            let exit = (-dot + root) / len
            if (enter > best || exit < NEAR) {
              continue
            }
            if (!shapes[4 * i + 3]) {
              rotation(axes, a, b, k + 3, mix)
              enter = -Infinity
              exit = Infinity
              for (let j = 0; j < 3; j++) {
                const u = axes[3 * j]!
                const v = axes[3 * j + 1]!
                const w = axes[3 * j + 2]!
                const o = ox * u + oy * v + oz * w
                const d = ray.dx * u + ray.dy * v + ray.dz * w
                const half = shapes[4 * i + j]!
                if (Math.abs(d) < 1e-12) {
                  if (Math.abs(o) > half) {
                    exit = -Infinity
                    break
                  }
                  continue
                }
                const t0 = (-half - o) / d
                const t1 = (half - o) / d
                enter = Math.max(enter, Math.min(t0, t1))
                exit = Math.min(exit, Math.max(t0, t1))
              }
            }
            const depth = enter >= NEAR ? enter : exit
            if (enter <= exit && depth >= NEAR && (depth < best || (depth === best && i < id))) {
              id = i
              best = depth
            }
          }
        }
      }
      if (id < 0) {
        return null
      }
      const point = (k: number) => a[k]! + mix * (b[k]! - a[k]!)
      const k = id * 7
      const center: [number, number, number] = [point(k), point(k + 1), point(k + 2)]
      return { id, center, depth: best, tested }
    },
  }
}
