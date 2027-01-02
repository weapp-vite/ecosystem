import { expect, it } from 'vitest'
import { decodeWav, encodeWav } from './wav'

// 8000 Hz，双声道，依次为 (-32768, 32767)、(16384, -16384)、(0, 1)。
const stereo = new Uint8Array([
  82,
  73,
  70,
  70,
  48,
  0,
  0,
  0,
  87,
  65,
  86,
  69,
  102,
  109,
  116,
  32,
  16,
  0,
  0,
  0,
  1,
  0,
  2,
  0,
  0x40,
  0x1F,
  0,
  0,
  0,
  0x7D,
  0,
  0,
  4,
  0,
  16,
  0,
  100,
  97,
  116,
  97,
  12,
  0,
  0,
  0,
  0,
  0x80,
  0xFF,
  0x7F,
  0,
  0x40,
  0,
  0xC0,
  0,
  0,
  1,
  0,
])

function mono(bits: number, samples: number[], format = 1) {
  const bytes = bits / 8
  const input = new Uint8Array(44 + samples.length + samples.length % 2)
  input.set(stereo.subarray(0, 44))
  input[4] = input.length - 8
  input[20] = format
  input[22] = 1
  new DataView(input.buffer).setUint32(28, 8000 * bytes, true)
  input[32] = bytes
  input[34] = bits
  input[40] = samples.length
  input.set(samples, 44)
  return input
}

it('deinterleaves signed PCM16 inside a subview and skips an odd padded JUNK chunk', () => {
  const buffer = new Uint8Array(stereo.length + 12)
  const input = buffer.subarray(1, -1)
  input.set(stereo.subarray(0, 36))
  input[4] += 10
  input.set([74, 85, 78, 75, 1, 0, 0, 0, 42, 0], 36)
  input.set(stereo.subarray(36), 46)
  expect(decodeWav(input)).toEqual({
    sampleRate: 8000,
    channels: [new Float32Array([-1, 0.5, 0]), new Float32Array([32767 / 32768, -0.5, 1 / 32768])],
  })
})

it.each([
  { bits: 8, bytes: [0, 128, 255], samples: [-1, 0, 127 / 128] },
  { bits: 24, bytes: [0, 0, 128, 255, 255, 255, 1, 0, 64], samples: [-1, -1 / 8388608, 0.5 + 1 / 8388608] },
  { bits: 32, bytes: [0, 0, 0, 128, 255, 255, 255, 255, 0, 0, 0, 64], samples: [-1, -1 / 2147483648, 0.5] },
])('decodes mono $bits-bit PCM without dropping low bits or reading padding', ({ bits, bytes, samples }) => {
  expect(decodeWav(mono(bits, bytes).buffer).channels).toEqual([new Float32Array(samples)])
})

it('clips float32 without quantizing in-range samples and preserves 192 kHz', () => {
  const input = mono(32, [0, 0, 0, 192, 1, 0, 0, 63, 0, 0, 0, 64], 3)
  const view = new DataView(input.buffer)
  view.setUint32(24, 192000, true)
  view.setUint32(28, 768000, true)
  const clip = decodeWav(input)
  expect(clip).toEqual({ sampleRate: 192000, channels: [new Float32Array([-1, 0.5 + 2 ** -24, 1])] })
  const output = encodeWav(clip)
  expect([...output.subarray(22, 36)]).toEqual([1, 0, 0, 238, 2, 0, 0, 220, 5, 0, 2, 0, 16, 0])
  expect([...output.subarray(44)]).toEqual([0, 128, 0, 64, 255, 127])
})

it('writes a complete PCM16 RIFF with saturated peaks and interleaved channels', () => {
  expect(encodeWav({
    sampleRate: 8000,
    channels: [new Float32Array([-2, 0.5, 0]), new Float32Array([2, -0.5, 1 / 32768])],
  })).toEqual(stereo)
})

it.each([Number.NaN, Infinity, -Infinity])('rejects non-finite sample %s in both directions', (value) => {
  const input = mono(32, [0, 0, 0, 0], 3)
  new DataView(input.buffer).setFloat32(44, value, true)
  expect(() => decodeWav(input)).toThrow(/finite/)
  expect(() => encodeWav({ sampleRate: 44100, channels: [new Float32Array(1), new Float32Array([value])] })).toThrow(/finite/)
})

it.each([
  [0, 0, /RIFF/],
  [8, 0, /WAVE/],
  [4, 46, /size/],
  [16, 14, /fmt/],
  [20, 6, /format/],
  [20, 3, /format/],
  [22, 3, /channels/],
  [24, 63, /sample rate/],
  [28, 1, /byte rate/],
  [32, 2, /alignment/],
  [34, 12, /format/],
  [36, 0, /data/],
  [40, 16, /Truncated/],
] as const)('rejects invalid header byte at offset %i set to %i', (offset, value, error) => {
  const input = stereo.slice()
  input[offset] = value
  expect(() => decodeWav(input)).toThrow(error)
})

it('rejects incomplete frames, missing padding and truncated trailing chunk headers', () => {
  expect(() => decodeWav(mono(24, [0, 0]))).toThrow(/alignment/)
  const unpadded = mono(8, [42]).subarray(0, -1)
  unpadded[4]--
  expect(() => decodeWav(unpadded)).toThrow(/padding/)
  const trailing = stereo.slice()
  trailing[40] = 8
  expect(() => decodeWav(trailing)).toThrow(/header/)
})

it('rejects empty or uneven channels and invalid output rates', () => {
  const channel = new Float32Array(1)
  expect(() => encodeWav({ sampleRate: 44100, channels: [new Float32Array(0)] })).toThrow(/length/)
  expect(() => encodeWav({ sampleRate: 44100, channels: [channel, new Float32Array(2)] })).toThrow(/length/)
  for (const sampleRate of [7999, 44100.5, 192001]) {
    expect(() => encodeWav({ sampleRate, channels: [channel] })).toThrow(/sample rate/)
  }
})
