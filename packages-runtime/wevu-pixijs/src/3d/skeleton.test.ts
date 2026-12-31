import { expect, it } from 'vitest'
import { createSkeleton3D } from './skeleton'

const bones = [{ parent: -1, offset: [0, 0, 0] }, { parent: 0, offset: [1, 0, 0] }] as const

it('rotates about the child pivot before the parent and blends normalized vertex influences', () => {
  const rig = createSkeleton3D(bones)
  const rest = new Float32Array([2, 0, 0, 1, 0, 1])
  const sample = rig.skin(rest, [0, 1], [1, 3])
  const out = sample()
  expect(out).toEqual(rest)
  rig.pose([0, 0, Math.PI / 2, 0, 0, Math.PI / 2])
  expect(sample()).toBe(out)
  expect(out[0]).toBeCloseTo(-0.75)
  expect(out[1]).toBeCloseTo(1.25)
  expect(out.slice(3)).toEqual(rest.slice(3))
  rig.pose([0, 0, 0, 0, 0, 0])
  expect(sample()).toEqual(rest)
})

it('preserves the bind pose for fractional parent offsets and multiple independent rigs', () => {
  const chain = [{ parent: -1, offset: [0.1, 0, 0] }, { parent: 0, offset: [0.2, 0, 0] }] as const
  const a = createSkeleton3D(chain)
  const b = createSkeleton3D(chain)
  const rest = b.palette.slice()
  a.pose([0, 0, 0, 0, 0, 1])
  expect(a.palette).not.toEqual(rest)
  expect(b.palette).toEqual(rest)
  const reset = a.pose([0, 0, 0, 0, 0, 0])
  expect(reset.every((n, i) => n === rest[i])).toBe(true)
})

it('crossfades through the short arc and rejects invalid input without corrupting the palette', () => {
  const rig = createSkeleton3D(bones)
  const palette = rig.pose([0, 0, 3, 0, 0, 0], [0, 0, -3, 0, 0, 0], 0.5)
  expect(palette[0]).toBeCloseTo(-1)
  const before = palette.slice()
  expect(() => rig.pose([0, 0, 0, 0, 0, Number.NaN])).toThrow(RangeError)
  expect(palette).toEqual(before)
  expect(() => createSkeleton3D([{ parent: 0, offset: [0, 0, 0] }])).toThrow(RangeError)
  const v = new Float32Array(6)
  expect(() => rig.skin(v, [2], [1])).toThrow(RangeError)
  expect(() => rig.skin(v, [1], [0])).toThrow(RangeError)
})
