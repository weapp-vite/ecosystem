import { createVectorKeyframeTrack } from '../keyframeTrack'

/** 绝对帧上的发射器状态。角度以向右为零，顺时针为正；缓动作用于下一段。 */
export interface VfxKey {
  readonly frame: number
  readonly ease: 'linear' | 'smooth' | 'hold'
  readonly x: number
  readonly y: number
  readonly rate: number
  readonly speed: number
  readonly size: number
  readonly angle: number
  readonly spread: number
  readonly gravity: number
  readonly opacity: number
}

/** 起止帧均可发射，寿命从各自的出生帧起算，不随发射结束而截断。 */
export interface VfxMotion {
  readonly start: number
  readonly end: number
  readonly life: number
  readonly burst: number
  readonly keys: readonly VfxKey[]
}

/** 按出生顺序写入存活粒子。朝向为速度方向（弧度），寿命进度和稳定随机值都在 [0, 1) 内。 */
export type VfxParticleWriter = (x: number, y: number, size: number, rotation: number, opacity: number, age: number, random: number) => void

const ease = {
  linear: (t: number) => t,
  smooth: (t: number) => t * t * (3 - 2 * t),
  hold: () => 0,
}

function fields(input: unknown) {
  if (typeof input !== 'object' || !input || Array.isArray(input)) {
    throw new TypeError('Expected a VFX motion or keyframe object')
  }
  return input as Record<string, unknown>
}

function range(name: string, value: unknown, min: number, max: number, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new RangeError(`Invalid VFX ${name}: expected ${integer ? 'an integer' : 'a number'} in ${min}..${max}`)
  }
  return value
}

function readMotion(input: unknown, lastFrame: number): VfxMotion {
  const layer = fields(input)
  const start = range('start', layer.start, 0, lastFrame, true)
  const end = range('end', layer.end, start, lastFrame, true)
  const life = range('life', layer.life, 1, 600, true)
  const burst = range('burst', layer.burst, 0, 512, true)
  const source = layer.keys
  if (!Array.isArray(source) || !source.length || source.length > lastFrame + 1) {
    throw new RangeError('Invalid VFX keyframe count')
  }
  const keys: VfxKey[] = []
  let previous = -1
  for (let i = 0; i < source.length; i++) {
    const key = fields(source[i])
    const frame = range('keyframe', key.frame, previous + 1, i === 0 ? 0 : lastFrame, true)
    const mode = key.ease
    if (mode !== 'linear' && mode !== 'smooth' && mode !== 'hold') {
      throw new RangeError('Invalid VFX easing')
    }
    keys.push(Object.freeze({
      frame,
      ease: mode,
      x: range('x', key.x, -4096, 4096),
      y: range('y', key.y, -4096, 4096),
      rate: range('rate', key.rate, 0, 240),
      speed: range('speed', key.speed, 0, 800),
      size: range('size', key.size, 1, 128),
      angle: range('angle', key.angle, -360, 360),
      spread: range('spread', key.spread, 0, 360),
      gravity: range('gravity', key.gravity, -1200, 1200),
      opacity: range('opacity', key.opacity, 0, 1),
    }))
    previous = frame
  }
  return Object.freeze({ start, end, life, burst, keys: Object.freeze(keys) })
}

function upperBound(items: readonly { frame: number }[], frame: number) {
  let low = 0
  let high = items.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (items[mid]!.frame <= frame) {
      low = mid + 1
    }
    else {
      high = mid
    }
  }
  return low
}

// 同一帧出生的粒子共享初始条件，只记录连续编号区间，不为每个粒子保留对象。
interface Batch extends Omit<VfxKey, 'ease' | 'rate'> {
  first: number
  limit: number
}

function schedule({ start, end, life, burst }: VfxMotion, fps: number, valuesAt: (frame: number) => number[]) {
  const batches: Batch[] = []
  let capacity = 0
  let oldest = 0
  let emitted = 0
  let sum = 0
  let correction = 0
  for (let frame = start; frame <= end; frame++) {
    const [x, y, rate, speed, size, angle, spread, gravity, opacity] = valuesAt(frame)
    // 在帧率换算前做补偿求和，保留跨帧的小数配额，例如每秒 0.1 个粒子。
    const increment = rate - correction
    const total = sum + increment
    correction = (total - sum) - increment
    sum = total
    const limit = burst + Math.floor(sum / fps)
    if (limit === emitted) {
      continue
    }
    batches.push({ frame, first: emitted, limit, x, y, speed, size, angle, spread, gravity, opacity })
    emitted = limit
    while (batches[oldest]!.frame + life <= frame) {
      oldest++
    }
    capacity = Math.max(capacity, emitted - batches[oldest]!.first)
    if (capacity > 4096) {
      throw new RangeError('VFX emitter exceeds 4096 live particles')
    }
  }
  return { batches, capacity }
}

// 按粒子编号和通道直接定位伪随机值，不依赖上一次采样的位置或顺序。
function random(seed: number, index: number) {
  let bits = seed + Math.imul(index + 1, 0x9E3779B9)
  bits = Math.imul(bits ^ (bits >>> 16), 0x21F0AAAD)
  bits = Math.imul(bits ^ (bits >>> 15), 0x735A2D97)
  return ((bits ^ (bits >>> 15)) >>> 0) / 2 ** 32
}

/** 编译不可变发射轨，支持按项目绝对帧正反向采样。整数帧发射，帧间按秒计算弹道。 */
export function compileVfxMotion(input: unknown, fps: number, lastFrame: number, seed: number) {
  range('fps', fps, 1, 120, true)
  range('lastFrame', lastFrame, 1, 1800, true)
  range('seed', seed, 0, 0xFFFFFFFF, true)
  const motion = readMotion(input, lastFrame)
  const { keys, life } = motion
  // 用覆盖 1800 帧的二次幂归一化，避免整数帧相减前再次舍入，导致整粒配额延迟一帧。
  const span = 2048
  const track = createVectorKeyframeTrack(keys.map(key => ({
    at: key.frame / span,
    ease: ease[key.ease],
    value: [key.x, key.y, key.rate, key.speed, key.size, key.angle, key.spread, key.gravity, key.opacity],
  })))
  const scratch = Array.from<number>({ length: 9 })
  const valuesAt = (frame: number) => track(frame / span, scratch)
  const { batches, capacity } = schedule(motion, fps, valuesAt)

  function pose(frame: number): VfxKey {
    range('frame', frame, 0, lastFrame)
    const [x, y, rate, speed, size, angle, spread, gravity, opacity] = valuesAt(frame)
    const { ease } = keys[upperBound(keys, frame) - 1]!
    return Object.freeze({ frame, ease, x, y, rate, speed, size, angle, spread, gravity, opacity })
  }

  function sample(frame: number, write: VfxParticleWriter): number {
    range('frame', frame, 0, lastFrame)
    let count = 0
    for (let i = upperBound(batches, frame - life); i < batches.length; i++) {
      const batch = batches[i]!
      if (batch.frame > frame) {
        break
      }
      const elapsed = frame - batch.frame
      const age = elapsed / life
      const time = elapsed / fps
      const deltaY = batch.gravity * time
      for (let id = batch.first; id < batch.limit; id++) {
        const angle = (batch.angle + (random(seed, id * 3) - 0.5) * batch.spread) * Math.PI / 180
        const speed = batch.speed * (0.8 + 0.4 * random(seed, id * 3 + 1))
        const vx = Math.cos(angle) * speed
        const vy = Math.sin(angle) * speed
        const rotation = vx === 0 && vy + deltaY === 0 ? angle : Math.atan2(vy + deltaY, vx)
        write(batch.x + vx * time, batch.y + (vy + deltaY * 0.5) * time, batch.size, rotation, batch.opacity, age, random(seed, id * 3 + 2))
      }
      count += batch.limit - batch.first
    }
    return count
  }

  return Object.freeze({ motion, capacity, pose, sample })
}
