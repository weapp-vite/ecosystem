import { describe, expect, it } from 'vitest'
import { resolveAppearance, tint } from '../components/bloub/appearance'

describe('resolveAppearance', () => {
  it('resolves defaults when props and preset are empty', () => {
    expect(resolveAppearance({})).toEqual({
      character: 'ghost',
      size: 96,
      state: 'idle',
      paused: false,
      plush: false,
      color: '',
      eyeColor: '',
      eyeScale: 1,
      eyeStyle: 'capsule',
      eyeBox: undefined,
      expression: undefined,
      follow: false,
      bodySrc: undefined,
      eyeSrc: undefined,
      animation: undefined,
    })
  })

  it('prefers explicit props over preset values', () => {
    const preset = {
      character: 'cloud' as const,
      size: 120,
      state: 'thinking' as const,
      paused: true,
      plush: true,
      color: '#112233',
      eyeColor: '#445566',
      eyeScale: 1.5,
      eyeStyle: 'arc' as const,
      eyeBox: { x: 50, y: 50, width: 100 },
      expression: 'happy' as const,
      follow: true,
      bodySrc: 'preset-body.png',
      eyeSrc: 'preset-eye.png',
      animation: { duration: 800, frames: [{ x: 0 }, { x: 4 }] },
    }
    const animation = { duration: 1200, frames: [{ y: 0 }, { y: 6 }] }

    expect(resolveAppearance({ preset })).toMatchObject(preset)
    expect(resolveAppearance({
      preset,
      character: 'glasses',
      size: 72,
      state: 'wink',
      paused: false,
      plush: false,
      color: '#AABBCC',
      eyeColor: '#CCBBAA',
      eyeScale: 0.5,
      eyeStyle: 'dot',
      eyeBox: { x: 40, y: 45, width: 80 },
      expression: 'sad',
      follow: false,
      bodySrc: 'custom-body.png',
      eyeSrc: 'custom-eye.png',
      animation,
    })).toEqual({
      character: 'glasses',
      size: 72,
      state: 'wink',
      paused: false,
      plush: false,
      color: '#AABBCC',
      eyeColor: '#CCBBAA',
      eyeScale: 0.5,
      eyeStyle: 'dot',
      eyeBox: { x: 40, y: 45, width: 80 },
      expression: 'sad',
      follow: false,
      bodySrc: 'custom-body.png',
      eyeSrc: 'custom-eye.png',
      animation,
    })
  })

  it('rejects invalid hex colors and clamps eyeScale', () => {
    expect(resolveAppearance({ color: 'red', eyeColor: '#12345', eyeScale: 5 })).toMatchObject({
      color: '',
      eyeColor: '',
      eyeScale: 2,
    })
    expect(resolveAppearance({ eyeScale: -1 }).eyeScale).toBe(0)
    expect(resolveAppearance({ preset: { eyeScale: 4 } }).eyeScale).toBe(2)
  })
})

describe('tint', () => {
  it('replaces flat colors while preserving alpha', () => {
    const pixels = new Uint8ClampedArray([
      10,
      20,
      30,
      255,
      40,
      50,
      60,
      128,
    ])

    tint(pixels, '#ff8000', false)

    expect(Array.from(pixels)).toEqual([
      255,
      128,
      0,
      255,
      255,
      128,
      0,
      128,
    ])
  })

  it('preserves shading around the alpha-weighted brightness midpoint', () => {
    const pixels = new Uint8ClampedArray([
      90,
      100,
      110,
      255,
      150,
      160,
      170,
      255,
      250,
      250,
      250,
      0,
    ])

    tint(pixels, '#643c14', true)

    expect(Array.from(pixels)).toEqual([
      70,
      30,
      0,
      255,
      130,
      90,
      50,
      255,
      220,
      180,
      140,
      0,
    ])
  })
})
