import { describe, expect, it } from 'vitest'
import { sampleAnimation } from '../components/bloub/timeline'

const animation = {
  duration: 1000,
  frames: [
    { x: 0, y: 0, rotate: 0, scale: 1 },
    { x: 10, y: -20, rotate: 40, scale: 2 },
  ],
}

describe('sampleAnimation', () => {
  it('returns an empty style for missing or non-animatable input', () => {
    expect(sampleAnimation(undefined, 0)).toBe('')
    expect(sampleAnimation({ duration: 1000, frames: [{ x: 0 }] }, 500)).toBe('')
    expect(sampleAnimation({ duration: 0, frames: [{ x: 0 }, { x: 1 }] }, 100)).toBe('')
  })

  it('interpolates frames and wraps across loops', () => {
    expect(sampleAnimation(animation, 0)).toBe(
      'transform:translate(0.000%,0.000%) rotate(0.000deg) scale(1.000)',
    )
    expect(sampleAnimation(animation, 250)).toBe(
      'transform:translate(5.000%,-10.000%) rotate(20.000deg) scale(1.500)',
    )
    expect(sampleAnimation(animation, 500)).toBe(
      'transform:translate(10.000%,-20.000%) rotate(40.000deg) scale(2.000)',
    )
    expect(sampleAnimation(animation, 750)).toBe(
      'transform:translate(5.000%,-10.000%) rotate(20.000deg) scale(1.500)',
    )
    expect(sampleAnimation(animation, 1000)).toBe(sampleAnimation(animation, 0))
    expect(sampleAnimation(animation, 1250)).toBe(sampleAnimation(animation, 250))
  })

  it('fills omitted frame fields with neutral transform defaults', () => {
    expect(sampleAnimation({
      duration: 1000,
      frames: [{}, { x: 10, y: 20 }],
    }, 250)).toBe(
      'transform:translate(5.000%,10.000%) rotate(0.000deg) scale(1.000)',
    )
  })
})
