export interface Dynamics {
  gravity: number
  restitution: number
  friction: number
}

export const defaults: Dynamics = { gravity: 0, restitution: 0.94, friction: 0.04 }
export const maxPoints = 192
export const maxSpeeds = 128
// [跟随槽位、接触点数、速度数]，接触记录为两槽位 + 坐标 + 法线，速度记录为槽位 + XYZ。
export const speedOffset = 3 + maxPoints * 8
const probeFloats = speedOffset + maxSpeeds * 4

// 仅调试帧附带探针和接触数。位姿排在最前，上传 WebGL 时限定视图长度。
export function debugBytes(count: number, poseBytes = count * 28) {
  return poseBytes + probeFloats * 4 + count
}

export function debugViews(count: number, data: ArrayBuffer, pose = new Float32Array(data, 0, count * 7)) {
  const start = data.byteLength - count - probeFloats * 4
  return {
    pose,
    probe: new Float32Array(data, start, probeFloats),
    hits: new Uint8Array(data, start + probeFloats * 4, count),
  }
}
/** 全景按固定步距分布采样，跟随时只提取目标的真实流形和速度。 */
export function denseProbe(bodies: { velocity: ArrayLike<number> }[], skip: number) {
  let standalone: Float32Array<ArrayBuffer> | undefined
  return (points: Float32Array, focus: number, target?: Float32Array<ArrayBuffer>) => {
    const data = target ?? (standalone ??= new Float32Array(probeFloats))
    const count = points[0]!
    const stride = focus < 0 ? Math.max(1, count / maxPoints) : 1
    let used = 0
    for (let i = 0; i < count && used < maxPoints; i += stride) {
      const k = 1 + Math.floor(i) * 8
      const a = points[k]! - skip
      const b = points[k + 1]! - skip
      if (focus >= 0 && a !== focus && b !== focus) {
        continue
      }
      // 世界法线由 B 指向 A，跟随 B 或 A 为静态墙时改为指向动态目标。
      const flip = focus >= 0 ? b === focus : a < 0
      const j = 3 + used++ * 8
      data[j] = flip ? b : a
      data[j + 1] = flip ? a : b
      for (let d = 0; d < 3; d++) {
        data[j + 2 + d] = points[k + 2 + d]!
        data[j + 5 + d] = (flip ? -1 : 1) * points[k + 5 + d]!
      }
    }
    data[0] = focus
    data[1] = used
    const speeds = focus < 0 ? Math.min(maxSpeeds, bodies.length) : 1
    data[2] = speeds
    for (let i = 0; i < speeds; i++) {
      const id = focus < 0 ? Math.floor((i + 0.5) * bodies.length / speeds) : focus
      const v = bodies[id]!.velocity
      const k = speedOffset + i * 4
      data[k] = id
      data[k + 1] = v[0]!
      data[k + 2] = v[1]!
      data[k + 3] = v[2]!
    }
    return data.buffer
  }
}

/** 冻结时仍可重绘与切换视角；每次单步只允许向空闲 Worker 派发一次。 */
export function densePlayback(report: (seq: number, contacts: number) => void) {
  let paused = false
  let pending = 0
  let next = 0
  let seq = 0
  let contacts = 0
  let parameters: Dynamics | undefined
  return {
    get paused() { return paused },
    pause(value: boolean) {
      paused = value
      pending = next = 0
      if (seq) {
        report(seq, contacts)
      }
    },
    step() {
      if (paused) {
        pending++
      }
    },
    allow(due: boolean) {
      if (!paused) {
        return due
      }
      if (!pending) {
        return false
      }
      pending--
      return true
    },
    tune(value: Dynamics) { parameters = value },
    takeParameters() {
      const value = parameters
      parameters = undefined
      return value
    },
    displayed(now: number, step: number, pairs: number) {
      seq = step
      contacts = pairs
      if (paused || now >= next) {
        report(seq, contacts)
        next = now + 250
      }
    },
    close() {
      paused = false
      pending = seq = next = 0
      parameters = undefined
    },
  }
}
