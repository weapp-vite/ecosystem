import type { AudioClip } from './mixer'

// FourCC 按字节顺序读写，RIFF 数值字段均为小端。
const RIFF = 0x52494646
const WAVE = 0x57415645
const FMT = 0x666D7420
const DATA = 0x64617461

function checkFormat(sampleRate: number, channels: number) {
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
    throw new RangeError('Invalid WAV sample rate (8000–192000 Hz)')
  }
  if (channels !== 1 && channels !== 2) {
    throw new RangeError('WAV requires one or two channels')
  }
}

function clipSample(value: number) {
  if (!Number.isFinite(value)) {
    throw new RangeError('WAV samples must be finite')
  }
  return Math.max(-1, Math.min(1, value))
}

function sampleReader(format: number, bits: number): (view: DataView, offset: number) => number {
  if (format === 3 && bits === 32) {
    return (view, offset) => clipSample(view.getFloat32(offset, true))
  }
  if (format === 1) {
    switch (bits) {
      case 8:
        return (view, offset) => (view.getUint8(offset) - 128) / 128
      case 16:
        return (view, offset) => view.getInt16(offset, true) / 32768
      case 24:
        // 从最高字节取符号，不越过最后一个三字节样本。
        return (view, offset) => (view.getInt8(offset + 2) * 65536 + view.getUint16(offset, true)) / 8388608
      case 32:
        return (view, offset) => view.getInt32(offset, true) / 2147483648
    }
  }
  throw new RangeError(`Unsupported WAV format ${format} (${bits} bits)`)
}

function readChunks(view: DataView) {
  if (view.byteLength < 12 || view.getUint32(0) !== RIFF || view.getUint32(8) !== WAVE) {
    throw new RangeError('Expected a RIFF/WAVE file')
  }
  if (view.getUint32(4, true) !== view.byteLength - 8) {
    throw new RangeError('Invalid WAV RIFF size')
  }
  let fmt = 0
  let data = 0
  let dataSize = 0
  let offset = 12
  while (offset < view.byteLength) {
    if (offset + 8 > view.byteLength) {
      throw new RangeError('Truncated WAV chunk header')
    }
    const id = view.getUint32(offset)
    const size = view.getUint32(offset + 4, true)
    const start = offset + 8
    offset = start + size + (size % 2)
    if (offset > view.byteLength) {
      throw new RangeError('Truncated WAV chunk or padding')
    }
    if (id === FMT) {
      if (fmt || (size !== 16 && (size < 18 || size !== 18 + view.getUint16(start + 16, true)))) {
        throw new RangeError('Invalid WAV fmt chunk')
      }
      fmt = start
    }
    else if (id === DATA) {
      if (!fmt || data || !size) {
        throw new RangeError('Expected one non-empty WAV data chunk after fmt')
      }
      data = start
      dataSize = size
    }
  }
  if (!data) {
    throw new RangeError('Missing WAV data chunk')
  }
  return { fmt, data, dataSize }
}

/** 解码单声道或双声道 RIFF/WAVE，支持 8/16/24/32 位 PCM 和 32 位浮点。保留采样率，浮点样本限幅到 [-1, 1]。 */
export function decodeWav(input: ArrayBuffer | Uint8Array): AudioClip {
  const view = ArrayBuffer.isView(input)
    ? new DataView(input.buffer, input.byteOffset, input.byteLength)
    : new DataView(input)
  const { fmt, data, dataSize } = readChunks(view)
  const count = view.getUint16(fmt + 2, true)
  const sampleRate = view.getUint32(fmt + 4, true)
  checkFormat(sampleRate, count)
  const bits = view.getUint16(fmt + 14, true)
  const read = sampleReader(view.getUint16(fmt, true), bits)
  const bytes = bits / 8
  const stride = count * bytes
  if (view.getUint16(fmt + 12, true) !== stride || view.getUint32(fmt + 8, true) !== sampleRate * stride || dataSize % stride) {
    throw new RangeError('Invalid WAV frame alignment or byte rate')
  }
  const frames = dataSize / stride
  const left = new Float32Array(frames)
  const right = count === 2 ? new Float32Array(frames) : undefined
  for (let i = 0, offset = data; i < frames; i++, offset += stride) {
    left[i] = read(view, offset)
    if (right) {
      right[i] = read(view, offset + bytes)
    }
  }
  return { sampleRate, channels: right ? [left, right] : [left] }
}

/** 将等长的非空声道交错写入小端 PCM16 WAV；样本按 32768 倍量化并限幅，拒绝非有限值。 */
export function encodeWav({ sampleRate, channels }: AudioClip): Uint8Array {
  checkFormat(sampleRate, channels.length)
  const frames = channels[0].length
  const stride = channels.length * 2
  const dataSize = frames * stride
  if (!frames || dataSize + 36 > 0xFFFFFFFF || (channels[1] && channels[1].length !== frames)) {
    throw new RangeError('Invalid WAV channel length')
  }
  const output = new Uint8Array(44 + dataSize)
  const view = new DataView(output.buffer)
  view.setUint32(0, RIFF)
  view.setUint32(4, 36 + dataSize, true)
  view.setUint32(8, WAVE)
  view.setUint32(12, FMT)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels.length, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * stride, true)
  view.setUint16(32, stride, true)
  view.setUint16(34, 16, true)
  view.setUint32(36, DATA)
  view.setUint32(40, dataSize, true)
  let offset = 44
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels.length; c++) {
      const sample = clipSample(channels[c][i])
      view.setInt16(offset, Math.min(32767, Math.round(sample * 32768)), true)
      offset += 2
    }
  }
  return output
}
