import { describe, expect, it } from 'vitest'
import { bodyImage, plush, shapes } from '../components/bloub/characters'

describe('characters', () => {
  it('exposes 14 basic shapes and 4 plush originals', () => {
    expect(Object.keys(shapes)).toHaveLength(14)
    expect(Object.keys(plush)).toHaveLength(4)
  })

  it('resolves a non-empty body image for every flat and plush character', () => {
    for (const [character, image] of Object.entries(shapes)) {
      expect(bodyImage(character as keyof typeof shapes, false)).toBe(image)
      expect(bodyImage(character as keyof typeof shapes, true)).not.toBe('')
      expect(bodyImage(character as keyof typeof shapes, true)).not.toBe(image)
    }
    for (const [character, image] of Object.entries(plush)) {
      expect(bodyImage(character as keyof typeof plush, true)).toBe(image)
      expect(bodyImage(character as keyof typeof plush, false)).toBe('')
    }
  })
})
