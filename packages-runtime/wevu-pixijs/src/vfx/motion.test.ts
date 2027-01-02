import type { VfxKey, VfxMotion, VfxParticleWriter } from './motion'
import { describe, expect, it, vi } from 'vitest'
import { compileVfxMotion } from './motion'

const key: VfxKey = {
  frame: 0,
  ease: 'linear',
  x: 0,
  y: 0,
  rate: 0,
  speed: 0,
  size: 10,
  angle: 0,
  spread: 0,
  gravity: 0,
  opacity: 1,
}
const motion: VfxMotion = { start: 0, end: 0, life: 16, burst: 1, keys: [key] }

function particles(emitter: { sample: (frame: number, write: VfxParticleWriter) => number }, frame: number) {
  const rows: Parameters<VfxParticleWriter>[] = []
  const count = emitter.sample(frame, (...row) => rows.push(row))
  expect(count).toBe(rows.length)
  return rows
}

describe('VFX motion', () => {
  it('samples all channels on the absolute timeline, retaining outgoing easing and the authored snapshot', () => {
    const keys = [
      { ...key },
      { frame: 4, ease: 'smooth', x: 8, y: -2, rate: 4, speed: 40, size: 16, angle: -90, spread: 180, gravity: -100, opacity: 0.5 },
      { ...key, frame: 8, ease: 'hold', x: 40 },
      { ...key, frame: 12, x: 64 },
    ]
    const emitter = compileVfxMotion({ ...motion, name: 'sparks', start: 5, end: 10, keys }, 60, 16, 1)
    keys[0]!.x = -100
    keys.pop()
    expect(emitter.motion).not.toHaveProperty('name')
    expect(emitter.motion.keys[0]!.x).toBe(0)
    expect(emitter.pose(2)).toEqual({
      frame: 2,
      ease: 'linear',
      x: 4,
      y: -1,
      rate: 2,
      speed: 20,
      size: 13,
      angle: -45,
      spread: 90,
      gravity: -50,
      opacity: 0.75,
    })
    expect(emitter.pose(5)).toMatchObject({ ease: 'smooth', x: 13 })
    expect(emitter.pose(11.75)).toMatchObject({ frame: 11.75, ease: 'hold', x: 40 })
    expect(emitter.pose(12)).toMatchObject({ ease: 'linear', x: 64 })
    expect(emitter.pose(16)).toMatchObject({ frame: 16, x: 64 })
  })

  it('adds a burst at start, emits through end and retains each birth pose until its own expiry', () => {
    const keys = [{ ...key, rate: 4, opacity: 0 }, { ...key, frame: 8, rate: 4, x: 80, size: 18 }]
    const emitter = compileVfxMotion({ ...motion, start: 2, end: 4, life: 3, keys }, 4, 8, 0)
    expect(particles(emitter, 1.99)).toEqual([])
    expect(particles(emitter, 2).map(row => row[5])).toEqual([0, 0])
    expect(particles(emitter, 4.5).map(([x, , size, , opacity, age]) => [x, size, opacity, age])).toEqual([
      [20, 12, 0.25, 2.5 / 3],
      [20, 12, 0.25, 2.5 / 3],
      [30, 13, 0.375, 0.5],
      [40, 14, 0.5, 0.5 / 3],
    ])
    expect(particles(emitter, 5).map(row => row[0])).toEqual([30, 40])
    expect(particles(emitter, 6.99).map(row => row[0])).toEqual([40])
    expect(particles(emitter, 7)).toEqual([])
    expect(emitter.capacity).toBe(4)
  })

  it('carries fractional emission across rate keys and counts the terminal frame without rounding each tick', () => {
    const keys = [{ ...key, ease: 'hold', rate: 3.5 }, { ...key, frame: 4, rate: 9.5 }]
    const emitter = compileVfxMotion({ ...motion, start: 1, end: 6, burst: 0, keys }, 10, 6, 42)
    expect([2.9, 3, 4, 5, 6].map(frame => particles(emitter, frame).length)).toEqual([0, 1, 2, 2, 3])
    const slow = compileVfxMotion({ ...motion, end: 9, burst: 0, keys: [{ ...key, rate: 0.1 }] }, 1, 9, 42)
    expect(particles(slow, 8.99)).toEqual([])
    expect(particles(slow, 9)[0]![5]).toBe(0)
  })

  it('keeps an exact whole-particle threshold when the project timeline is extended', () => {
    const keys = [key, { ...key, frame: 1, rate: 2 }, { ...key, frame: 3 }]
    const layer = { ...motion, start: 2, end: 2, burst: 0, keys }
    for (const lastFrame of [4, 10]) {
      const emitter = compileVfxMotion(layer, 1, lastFrame, 0)
      expect(emitter.pose(2).rate).toBe(1)
      expect(particles(emitter, 2)).toHaveLength(1)
    }
  })

  it('uses seconds for gravity and points along the instantaneous velocity, including at fractional frames', () => {
    const keys = [{ ...key, speed: 40, gravity: 16 }]
    const emitter = compileVfxMotion({ ...motion, burst: 2, keys }, 4, 8, 77)
    const first = particles(emitter, 2.5)
    const second = particles(emitter, 5)
    expect(first[0]![0]).not.toBe(first[1]![0])
    const t = 2.5 / 4
    for (const [index, [x, y, , rotation]] of first.entries()) {
      expect(x).toBeGreaterThan(0)
      expect(y).toBeCloseTo(8 * t * t)
      expect(rotation).toBeCloseTo(Math.atan2(16 * t, x / t))
      expect(second[index]![0]).toBeCloseTo(x * 2)
      expect(second[index]![1]).toBeCloseTo(y * 4)
    }
  })

  it('reconstructs seeded cone particles after reverse seeks without consuming ambient randomness', () => {
    const keys = [{ ...key, speed: 50, angle: -90, spread: 80, rate: 16 }]
    const layer = { ...motion, end: 15, life: 5, keys }
    const rng = vi.spyOn(Math, 'random')
    try {
      const emitter = compileVfxMotion(layer, 8, 16, 0)
      const rows = particles(emitter, 8.25)
      const later = particles(emitter, 9.25)
      expect(later.slice(0, -2).map(row => row[6])).toEqual(rows.slice(2).map(row => row[6]))
      particles(emitter, 0)
      expect(particles(emitter, 8.25)).toEqual(rows)
      expect(particles(compileVfxMotion(layer, 8, 16, 0), 8.25)).toEqual(rows)
      expect(particles(compileVfxMotion(layer, 8, 16, 0xFFFFFFFF), 8.25)).not.toEqual(rows)
      expect(rng).not.toHaveBeenCalled()
      expect(new Set(rows.map(row => row[3])).size).toBeGreaterThan(1)
      for (const [, , , rotation, , , random] of rows) {
        expect(rotation).toBeGreaterThanOrEqual(-130 * Math.PI / 180)
        expect(rotation).toBeLessThanOrEqual(-50 * Math.PI / 180)
        expect(random).toBeGreaterThanOrEqual(0)
        expect(random).toBeLessThan(1)
      }
    }
    finally {
      rng.mockRestore()
    }
  })

  it('limits the live peak, not total births, including the burst and simultaneous expiries', () => {
    const layer = { ...motion, end: 31, burst: 512, keys: [{ ...key, rate: 224 }] }
    const emitter = compileVfxMotion(layer, 1, 31, 0)
    expect(emitter.capacity).toBe(4096)
    let count = 0
    emitter.sample(15.75, () => count++)
    expect(count).toBe(4096)
    count = 0
    emitter.sample(16, () => count++)
    expect(count).toBe(3584)
    expect(() => compileVfxMotion({ ...layer, keys: [{ ...key, rate: 224.0625 }] }, 1, 31, 0)).toThrow(/4096/)
    const empty = compileVfxMotion({ ...motion, start: 1, end: 1, life: 600, burst: 0 }, 120, 1, 0)
    expect(empty.capacity).toBe(0)
    expect(particles(empty, 1)).toEqual([])
  })

  it('rejects missing, unordered or invalid absolute keys and out-of-range motion parameters', () => {
    for (const keys of [
      [],
      [null],
      [{ ...key, frame: 1 }],
      [key, key],
      [key, { ...key, frame: 4 }, { ...key, frame: 3 }],
      [key, { ...key, frame: 0.5 }],
      [key, { ...key, frame: 9 }],
      [{ ...key, ease: 'step' }],
    ]) {
      expect(() => compileVfxMotion({ ...motion, keys }, 8, 8, 0)).toThrow()
    }
    for (const invalid of [
      { x: Infinity },
      { y: -4097 },
      { rate: 241 },
      { speed: -1 },
      { gravity: 1201 },
      { size: 0 },
      { opacity: Number.NaN },
      { angle: -361 },
      { spread: 361 },
    ]) {
      expect(() => compileVfxMotion({ ...motion, keys: [{ ...key, ...invalid }] }, 8, 8, 0)).toThrow(RangeError)
    }
    for (const invalid of [{ start: 1 }, { end: 9 }, { life: 0 }, { life: 601 }, { burst: 0.5 }, { burst: 513 }]) {
      expect(() => compileVfxMotion({ ...motion, ...invalid }, 8, 8, 0)).toThrow(RangeError)
    }
  })

  it('rejects invalid clocks, seeds and seeks before producing particles', () => {
    for (const [fps, lastFrame, seed] of [[0, 1, 0], [121, 1, 0], [60, 1801, 0], [60, 1.5, 0], [60, 1, -1], [60, 1, 2 ** 32]]) {
      expect(() => compileVfxMotion(motion, fps, lastFrame, seed)).toThrow(RangeError)
    }
    const emitter = compileVfxMotion(motion, 60, 1, 0)
    const write = vi.fn()
    for (const frame of [-0.1, 1.1, Number.NaN]) {
      expect(() => emitter.pose(frame)).toThrow(RangeError)
      expect(() => emitter.sample(frame, write)).toThrow(RangeError)
    }
    expect(write).not.toHaveBeenCalled()
  })
})
