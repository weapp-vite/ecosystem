import { expect, it } from 'vitest'
import { createAdaptiveFilterQuality2D } from './effectQuality'

it('rejects bad budgets and ignores isolated spikes, invalid samples and partial recovery', () => {
  for (const budget of [0, -2, Number.NaN, Infinity]) {
    expect(() => createAdaptiveFilterQuality2D(budget)).toThrow(RangeError)
  }
  const quality = createAdaptiveFilterQuality2D()
  function feed(ms: number, frames: number) {
    for (let i = 0; i < frames; i++) {
      quality.sample(ms)
    }
    return quality.scale
  }
  quality.sample(80)
  expect(feed(16.7, 11)).toBe(1)
  expect(feed(26, 12)).toBe(0.5)
  expect(feed(26, 24)).toBe(0.25)
  expect(feed(16.7, 36)).toBe(0.25)
  expect(feed(Number.NaN, 12)).toBe(0.25)
  expect(feed(0, 12)).toBe(0.25)
  quality.sample(30)
  expect(feed(16.7, 47)).toBe(0.25)
  expect(feed(16.7, 12)).toBe(0.5)
  expect(feed(16.7, 48)).toBe(1)
  feed(35, 11)
  quality.reset()
  expect(quality.sample(35)).toBe(1)
})
