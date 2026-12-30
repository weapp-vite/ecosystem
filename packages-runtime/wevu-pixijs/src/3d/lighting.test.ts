import { describe, expect, it } from 'vitest'
import { createGlossMaterial3D, createLitMaterial3D } from './lighting'
import { createPlanarShadow3D } from './shadow'

describe('WebGL 1 light budgets', () => {
  const point = { position: [0, 0, 1], radius: 1, color: [1, 1, 1] } as const
  it('rejects overflow without changing the active lights', () => {
    const material = createLitMaterial3D({ points: [point, point, point, point] })
    expect(() => material.setLights({ points: [point, point, point, point, point] })).toThrow(RangeError)
    expect(material.uniforms.uCount).toBe(4)
  })
  it.each([0, -1, Number.NaN, Infinity])('rejects radius %s', (radius) => {
    expect(() => createLitMaterial3D({ points: [{ ...point, radius }] })).toThrow(RangeError)
  })
  it('rejects a direction without a defined orientation', () => {
    expect(() => createLitMaterial3D({ directional: { direction: [0, 0, 0], color: [1, 1, 1] } })).toThrow(RangeError)
  })
})

it('keeps camera and gloss independent when changing lights on shared shader instances', () => {
  const a = createGlossMaterial3D({}, { power: 12, rim: [1, 0, 0] })
  const b = createGlossMaterial3D({})
  a.eye[0] = 2
  a.setLights({ directional: { direction: [0, 0, -2], color: [1, 1, 1] } })
  expect(a.uniforms.uEyePower).toEqual(new Float32Array([2, 0, 5, 12]))
  expect(b.eye[0]).toBe(0)
  expect(a.uniforms.uToLight).toMatchObject({ 2: 1 })
  expect(() => createGlossMaterial3D({}, { power: 0 })).toThrow(RangeError)
})

it('projects along light rays onto tilted planes and leaves output untouched for misses', () => {
  const plane = { normal: [0, 2, 2], point: [0, 1, 0] } as const
  const project = createPlanarShadow3D(plane, [1, -2, 0])
  const out: [number, number, number] = [0, 3, 2]
  expect(project(out, out)).toEqual([2, -1, 2])
  expect(project([0, -2, 0], out)).toBeNull()
  expect(out).toEqual([2, -1, 2])
  expect(() => createPlanarShadow3D(plane, [1, 0, 0])).toThrow(RangeError)
})
