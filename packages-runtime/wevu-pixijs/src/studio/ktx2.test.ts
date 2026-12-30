/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { read, VK_FORMAT_BC1_RGB_SRGB_BLOCK, VK_FORMAT_BC1_RGBA_UNORM_BLOCK, VK_FORMAT_BC3_SRGB_BLOCK, VK_FORMAT_R8G8B8A8_SRGB, write } from 'ktx-parse'
import { expect, it } from 'vitest'
import { decodeKtx2, encodeKtx2 } from './ktx2'

const base = { width: 5, height: 3, rgba: new Uint8Array(60).fill(255) }
const half = { width: 2, height: 1, rgba: new Uint8Array([0, 0, 255, 255, 255, 0, 0, 255]) }
const last = { width: 1, height: 1, rgba: new Uint8Array([0, 255, 0, 255]) }

it.each([
  ['rgba8', VK_FORMAT_R8G8B8A8_SRGB, 1, 4, [0, 1, 2, 31]],
  ['bc1', VK_FORMAT_BC1_RGB_SRGB_BLOCK, 128, 8, [0]],
  ['bc3', VK_FORMAT_BC3_SRGB_BLOCK, 130, 16, [31, 0]],
] as const)('writes interoperable %s descriptors and reads the mip chain repacked by ktx-parse', (format, vk, model, block, channels) => {
  const chain = [base, half, last]
  const file = read(encodeKtx2(chain, { format, srgb: true }))
  expect(file.vkFormat).toBe(vk)
  expect(file.levelCount).toBe(3)
  const dfd = file.dataFormatDescriptor[0]
  expect(dfd.colorModel).toBe(model)
  expect(dfd.transferFunction).toBe(2)
  expect(dfd.bytesPlane[0]).toBe(block)
  expect(dfd.samples.map(sample => sample.channelType)).toEqual(channels)
  expect(file.levels.map(({ levelData }) => levelData.length)).toEqual(format === 'rgba8' ? [60, 8, 4] : [2 * block, block, block])
  for (const { levelData } of file.levels) {
    expect(levelData.byteOffset % block).toBe(0)
  }
  expect(file.levels[0].levelData.byteOffset).toBeGreaterThan(file.levels[1].levelData.byteOffset)
  const encoded = write(file)
  const buffer = new Uint8Array(encoded.length + 2)
  buffer.set(encoded, 1)
  for (const [level, image] of chain.entries()) {
    const result = decodeKtx2(buffer.subarray(1, -1), { level })
    expect(result).toEqual({ ...image, srgb: true, levelCount: 3, level, format })
  }
})

it('preserves linear RGBA bytes and BC3 alpha on an incomplete edge block', () => {
  const image = { ...last, rgba: new Uint8Array([0, 255, 0, 79]) }
  for (const format of ['rgba8', 'bc3'] as const) {
    const bytes = encodeKtx2(image, { format })
    const output = decodeKtx2(bytes)
    expect(output.rgba).toEqual(image.rgba)
    expect(output.srgb).toBe(false)
    if (format === 'rgba8') {
      expect(output.rgba.buffer).toBe(bytes.buffer)
    }
  }
  expect(() => encodeKtx2(image, { format: 'bc1' })).toThrow(/opaque/)
})

it('distinguishes BC1 RGB black from RGBA transparent black for the same fourth selector', () => {
  const file = read(encodeKtx2(last, { format: 'bc1' }))
  file.levels[0].levelData.set([0, 0, 255, 255, 3, 0, 0, 0])
  expect([...decodeKtx2(write(file)).rgba]).toEqual([0, 0, 0, 255])
  file.vkFormat = VK_FORMAT_BC1_RGBA_UNORM_BLOCK
  file.dataFormatDescriptor[0].samples[0].channelType = 1
  expect([...decodeKtx2(write(file)).rgba]).toEqual([0, 0, 0, 0])
})

it('refuses invalid input mip chains, sizes and selection before handling pixel data', () => {
  expect(() => encodeKtx2([])).toThrow(/level/)
  expect(() => encodeKtx2([base, last])).toThrow(/level 1/)
  expect(() => encodeKtx2([last, last])).toThrow(/level count/)
  expect(() => encodeKtx2({ ...last, width: 0 })).toThrow(/dimensions/)
  expect(() => encodeKtx2({ ...last, rgba: new Uint8Array(3) })).toThrow(/RGBA8/)
  const bytes = encodeKtx2([base, half])
  for (const level of [-1, 0.5, 2]) {
    expect(() => decodeKtx2(bytes, { level })).toThrow(/out of range/)
  }
  expect(() => decodeKtx2(bytes.subarray(0, -1), { level: 1 })).toThrow(/level 0/)
})

it.each([
  [0, 0, /header/],
  [12, 97, /vkFormat/],
  [20, 4097, /dimensions/],
  [28, 1, /2D/],
  [32, 2, /2D/],
  [36, 6, /2D/],
  [44, 3, /supercompression/],
  [48, 100, /descriptor/],
  [52, 0, /descriptor/],
  [60, 32, /key\/value/],
  [80, 104, /offset/],
  [84, 1, /32 bits/],
  [88, 2, /length/],
  [96, 8, /length/],
])('rejects malformed or unsupported container fields at byte %i', (offset, value, reason) => {
  const bytes = encodeKtx2(last)
  new DataView(bytes.buffer).setUint32(offset, value, true)
  expect(() => decodeKtx2(bytes)).toThrow(reason)
})

it('rejects mismatched color spaces, channel packing and truncated key/value entries', () => {
  const file = read(encodeKtx2(last))
  const dfd = file.dataFormatDescriptor[0]
  dfd.transferFunction = 2
  expect(() => decodeKtx2(write(file))).toThrow(/transfer/)
  dfd.transferFunction = 1
  dfd.samples[0].bitOffset = 8
  expect(() => decodeKtx2(write(file))).toThrow(/channel/)
  dfd.samples[0].bitOffset = 0
  const bytes = write(file)
  const view = new DataView(bytes.buffer)
  view.setUint32(view.getUint32(56, true), bytes.length, true)
  expect(() => decodeKtx2(bytes)).toThrow(/key\/value entry/)
})

it.each([0, 100])('rejects missing or out-of-bounds ETC1S alpha slices of length %i before WASM', (length) => {
  const file = read(readFileSync(new URL('../../test/fixtures/studio-ktx2/etc1s.ktx2', import.meta.url)))
  const image = file.globalData!.imageDescs[0]
  image.alphaSliceByteOffset = 0
  image.alphaSliceByteLength = length
  expect(() => decodeKtx2(write(file))).toThrow(/BasisLZ slices/)
})

// basisu -ktx2 -mipmap -mip_filter box；8×4，左半红色不透明，右半蓝色 Alpha 85。
// UASTC 分别使用 -uastc -ktx2_no_zstandard 与 -uastc -linear。
it.each(['etc1s', 'uastc', 'uastc-zstd'])('recognizes %s without silently treating Basis blocks as RGBA', (name) => {
  const bytes = readFileSync(new URL(`../../test/fixtures/studio-ktx2/${name}.ktx2`, import.meta.url))
  expect(() => decodeKtx2(bytes, { level: 3 })).toThrow(/requires a Basis Universal transcoder/)
  expect(() => decodeKtx2(bytes.subarray(0, -1))).toThrow(/level 0/)
})
