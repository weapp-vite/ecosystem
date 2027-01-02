import { describe, expect, it } from 'vitest'
import { createPerception, readPerception } from './perception'

const config = { range: 10, fov: 90, memory: 2, decay: 4, switchMargin: 1 }
const self = { id: 'self', team: 'red', position: { x: 0, y: 0 } }

function enemy(id: string, x: number, y = 0) {
  return { id, team: 'blue', position: { x, y } }
}

describe('perception', () => {
  it('reads only validated configuration values into an independent frozen snapshot', () => {
    const source = { range: 64, fov: 360, memory: 60, decay: 100, switchMargin: 100, other: 1 }
    const copy = readPerception(source)
    source.range = 0
    expect(copy).toEqual({ range: 64, fov: 360, memory: 60, decay: 100, switchMargin: 100 })
    expect(Object.isFrozen(copy)).toBe(true)
    for (const [field, max] of Object.entries(copy)) {
      for (const value of [-1, max + 0.1, Number.NaN, Infinity, '0', undefined]) {
        expect(() => readPerception({ ...copy, [field]: value })).toThrow(RangeError)
      }
    }
    expect(() => readPerception(null)).toThrow(TypeError)
    expect(() => createPerception({ ...config, memory: -1 })).toThrow(RangeError)
  })

  it('applies the full cone and range inclusively before consulting the line of sight', () => {
    const perception = createPerception({ ...config, memory: 0 })
    const targets = [enemy('left', -1, 1), enemy('right', 1, 1), enemy('front', 0, 10), enemy('outside', 2, 1), enemy('far', 0, 10.01)]
    const checked: number[] = []
    perception.observe(self, Math.PI / 2, targets, 0, (from, to) => {
      checked.push(to.x - from.x)
      return to.x >= 0
    })
    expect(checked).toEqual([-1, 1, 0])
    expect(perception.contacts.map(c => c.id)).toEqual(['right', 'front'])
    expect(perception.observe(self, -Math.PI / 2, targets, 0)).toBeUndefined()
    const point = createPerception({ range: 0, fov: 0, memory: 0, decay: 0, switchMargin: 0 })
    expect(point.observe(self, 0, [enemy('same', 0)], 0)?.id).toBe('same')
    const panoramic = createPerception({ ...config, fov: 360 })
    expect(panoramic.observe(self, 0, [enemy('behind', -10)], 0)?.id).toBe('behind')
  })

  it('keeps a last-seen position and score through occlusion, then expires even an absent contact', () => {
    const perception = createPerception(config)
    const actor = enemy('runner', 4)
    const seen = perception.observe(self, 0, [actor], 0)
    actor.position.x = 1
    const hidden = perception.observe(self, 0, [actor], 0.75, () => false)
    expect(hidden).toEqual({ id: 'runner', position: { x: 4, y: 0 }, visible: false, threat: 6, age: 0.75 })
    expect(perception.observe(self, 0, [], 1)?.age).toBe(1.75)
    expect(perception.observe(self, 0, [], 0.25)).toBeUndefined()
    expect(perception.contacts).toEqual([])
    expect(seen).toMatchObject({ position: { x: 4, y: 0 }, age: 0, visible: true })
  })

  it('accumulates and decays provocation without revealing hidden enemies or extending memory', () => {
    const perception = createPerception(config)
    const near = enemy('near', 1)
    const far = enemy('far', 8)
    perception.provoke(far, 6)
    perception.provoke(far, 6)
    expect(perception.observe(self, 0, [far], 0.5, () => false)).toBeUndefined()
    expect(perception.contacts).toEqual([])
    expect(perception.observe(self, 0, [near, far], 0)).toMatchObject({ id: 'far', threat: 12 })
    expect(perception.observe(self, 0, [far, near], 1.25)?.id).toBe('near')
    far.position.x = -2
    perception.provoke(far, 100)
    expect(perception.observe(self, 0, [far, near], 1)?.id).toBe('near')
    expect(perception.contacts[1]).toMatchObject({ position: { x: 8 }, visible: false, age: 1 })
    perception.provoke(far, 100)
    expect(perception.observe(self, 0, [far], 1)?.id).toBe('near')
    expect(perception.observe(self, Math.PI, [far], 0)).toMatchObject({ id: 'far', threat: 8 })
  })

  it('breaks initial ties by id, retains the lock inside the margin and loses it on occlusion', () => {
    const perception = createPerception(config)
    const a = enemy('a', 5)
    const b = enemy('b', 5)
    expect(perception.observe(self, 0, [b, a], 0)?.id).toBe('a')
    b.position.x = 4.25
    expect(perception.observe(self, 0, [a, b], 0)?.id).toBe('a')
    b.position.x = 3.75
    expect(perception.observe(self, 0, [b, a], 0)?.id).toBe('b')
    expect(perception.observe(self, 0, [a, b], 0, (_, to) => to.x === 5)?.id).toBe('a')
    perception.provoke(b, 20)
    perception.reset()
    expect(perception.contacts).toEqual([])
    b.position.x = 5
    expect(perception.observe(self, 0, [a, b], 0)?.id).toBe('a')
  })

  it('forgets inactive and friendly targets immediately along with their hostility', () => {
    const perception = createPerception(config)
    const a = enemy('a', 2)
    const b = enemy('b', 3)
    perception.provoke(a, 12)
    perception.provoke(b, 15)
    perception.observe(self, 0, [a, b], 0)
    expect(perception.observe(self, 0, [{ ...a, active: false }, { ...b, team: self.team }], 0)).toBeUndefined()
    expect(perception.observe(self, 0, [a, b], 0)).toMatchObject({ id: 'a', threat: 8 })
    expect(perception.observe({ ...self, active: false }, 0, [a, b], 0)).toBeUndefined()
    expect(perception.contacts).toEqual([])
  })

  it('limits retained contacts by rank rather than candidate order', () => {
    const perception = createPerception(config)
    const targets = Array.from({ length: 129 }, (_, i) => enemy(String(i), 10 - i / 16))
    expect(perception.observe(self, 0, targets, 0)?.id).toBe('128')
    perception.observe(self, 0, [], 1)
    expect(perception.contacts).toHaveLength(128)
    expect(perception.contacts.at(-1)?.id).toBe('1')
  })

  it('rejects invalid time, angle, positions and hostility without aging a prior observation', () => {
    const perception = createPerception(config)
    const actor = enemy('a', 4)
    perception.provoke(actor, 10)
    perception.observe(self, 0, [actor], 0)
    for (const value of [-1, Infinity, Number.NaN]) {
      expect(() => perception.observe(self, 0, [], value)).toThrow(RangeError)
      expect(() => perception.provoke(actor, value)).toThrow(RangeError)
    }
    expect(() => perception.observe(self, Infinity, [], 1)).toThrow(RangeError)
    expect(() => perception.observe(self, 0, [actor, enemy('bad', Infinity)], 1)).toThrow(RangeError)
    expect(perception.observe(self, 0, [], 1)).toMatchObject({ age: 1, threat: 12 })
  })
})
