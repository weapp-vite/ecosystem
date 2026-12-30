/** 每体为 XYZ 和 XYZW 四元数。压缩包按四字节对齐，之后可原样附加诊断数据。 */
export function poseDeltaBytes3D(count: number) {
  if (!Number.isSafeInteger(count) || count < 1 || count > 0x7FFFFFFF / 28) {
    throw new RangeError('Invalid pose count')
  }
  return Math.ceil(count * 7 * 25 / 32) * 4
}

export interface PosePacket3D {
  readonly data: ArrayBuffer
  readonly delta: boolean
}

/**
 * 从固定的七浮点位姿流编码。packet 仅覆盖独立缓冲开头的 stream.length 个浮点数，后缀由调用方写入。
 * 首帧、重置后和差量过大时自动发完整帧。返回的包只借用到下一次编码；
 * 可直接 postMessage 结构化克隆，不可转移或改写编码器正在使用的缓冲。
 */
export function createPoseStreamEncoder3D(stream: Float32Array, packet?: Float32Array<ArrayBuffer>) {
  const words = stream.length
  const limit = poseDeltaBytes3D(words / 7)
  const full = packet ?? new Float32Array(words)
  if (!(stream instanceof Float32Array) || !(full instanceof Float32Array) || !(full.buffer instanceof ArrayBuffer)
    || full.length !== words || full.byteOffset || full.buffer === stream.buffer) {
    throw new RangeError('Expected an independent pose prefix matching the stream')
  }
  const next = new Int32Array(stream.buffer, stream.byteOffset, words)
  const base = new Int32Array(full.buffer, 0, words)
  const extra = new Uint8Array(full.buffer, full.byteLength)
  const output = new Uint8Array(limit + extra.length)
  const raw: PosePacket3D = { data: full.buffer, delta: false }
  const compressed: PosePacket3D = { data: output.buffer, delta: true }
  let synced = false

  // 按原始位模式作模 2³² 差分。高字节为 0x80 时另存高 16 位；每 16 字预留一次扩展。
  function pack() {
    let pos = 0
    for (let i = 0; i < words; i++) {
      const word = next[i]! - base[i]! | 0
      output[pos++] = word
      output[pos++] = word >> 8
      if (word < -0x7F0000 || word > 0x7FFFFF) {
        if (pos + 3 + 3 * (words - i - 1) > limit) {
          return false
        }
        output[pos++] = 0x80
        output[pos++] = word >> 16
        output[pos++] = word >> 24
      }
      else {
        output[pos++] = word >> 16
      }
    }
    output.fill(0, pos, limit)
    output.set(extra, limit)
    return true
  }
  return {
    /** 完整帧缓冲和差分缓冲合计，不含外部物理流。 */
    bytes: full.buffer.byteLength + output.byteLength,
    reset() { synced = false },
    encode(): PosePacket3D {
      if (!next.length || !base.length || !output.length) {
        throw new Error('Detached pose buffer')
      }
      const delta = synced && pack()
      base.set(next)
      synced = true
      return delta ? compressed : raw
    },
  }
}

/**
 * 顺序解码一条会话的位姿流，返回值只读并保留到下一帧绘制完成。调用方须先核对帧号。
 * 完整包借用其前缀；增量包使用双缓冲。丢包、切换世界或重启 Worker 时两端同时 reset。
 */
export function createPoseStreamDecoder3D(count: number) {
  const limit = poseDeltaBytes3D(count)
  const words = count * 7
  const pool: { bits: Int32Array, pose: Float32Array<ArrayBuffer> }[] = []
  let slot = 0
  let previous: Int32Array | undefined
  return {
    reset() { previous = undefined },
    /** tailBytes 指诊断区字节数，必须与发送端的完整帧后缀一致。 */
    decode(data: ArrayBuffer, delta: boolean, tailBytes = 0) {
      if (!Number.isSafeInteger(tailBytes) || tailBytes < 0 || data.byteLength !== (delta ? limit : words * 4) + tailBytes) {
        previous = undefined
        throw new RangeError('位姿数据不完整或帧规格不符')
      }
      if (!delta) {
        previous = new Int32Array(data, 0, words)
        return new Float32Array(data, 0, words)
      }
      const base = previous
      previous = undefined
      if (!base?.length) {
        throw new Error('缺少差分基准帧')
      }
      const target = 1 - slot
      if (!pool[target]?.bits.length) {
        const bits = new Int32Array(words)
        pool[target] = { bits, pose: new Float32Array(bits.buffer) }
      }
      const { bits, pose } = pool[target]!
      const packet = new Uint8Array(data, 0, limit)
      let pos = 0
      for (let i = 0; i < words; i++) {
        const low = packet[pos++]! | (packet[pos++]! << 8)
        let high = packet[pos++]!
        if (high === 0x80) {
          if (pos + 2 + (words - i - 1) * 3 > limit) {
            throw new RangeError('差分位姿越界')
          }
          high = packet[pos++]! | (packet[pos++]! << 8)
        }
        else {
          high = high << 24 >> 24
        }
        bits[i] = base[i]! + (low | (high << 16))
      }
      slot = target
      previous = bits
      return pose
    },
  }
}

/** 对单在途链路采样 16 次。至少 12 次往返残差达 2 ms 才启用差分；低延迟链路保留原帧。 */
export function createPoseTransferPolicy3D() {
  let samples = 0
  let slow = 0
  return {
    get enabled() { return slow >= 12 && samples === 16 },
    observe(residualMs: number) {
      if (samples < 16 && Number.isFinite(residualMs)) {
        samples++
        slow += Number(residualMs >= 2)
      }
    },
    reset() { samples = slow = 0 },
  }
}
