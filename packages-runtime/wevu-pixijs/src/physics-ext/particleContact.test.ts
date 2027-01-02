import { expect, it } from 'vitest'
import { createPolygonBody2D } from '../studio/surfaces/polygon-body'
import { resolveParticleContact } from './particleContact'

type XYZ = [number, number, number]
const box = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const

it('distinguishes a corner miss from a radial rebound regardless of Z', () => {
  const wall = createPolygonBody2D(box, 0)
  const position: XYZ = [1.375, 1.5, 100]
  const velocity: XYZ = [-3, -4, 7]
  expect(resolveParticleContact(wall, position, velocity, 1, 0.6, 1, 0)).toBe(-1)
  expect(position).toEqual([1.375, 1.5, 100])
  expect(velocity).toEqual([-3, -4, 7])
  expect(resolveParticleContact(wall, position, velocity, 1, 1, 1, 0)).toBeCloseTo(10)
  expect(position[0]).toBeCloseTo(1.6)
  expect(position[1]).toBeCloseTo(1.8)
  expect(position[2]).toBe(100)
  expect(velocity[0]).toBeCloseTo(3)
  expect(velocity[1]).toBeCloseTo(4)
  expect(velocity[2]).toBe(7)
})

it('moves an embedded disk through the nearest slanted face without braking its escape', () => {
  const diamond = [[0, -2], [0, -2], [2, 0], [0, 2], [-2, 0], [0, -2]] as const
  for (const points of [diamond, [...diamond].reverse()]) {
    const wall = createPolygonBody2D(points, 0)
    const position: XYZ = [0.75, 0.25, -4]
    const velocity: XYZ = [1, 1, 3]
    expect(resolveParticleContact(wall, position, velocity, 1, Math.SQRT1_2, 1, 1)).toBe(0)
    expect(position[0]).toBeCloseTo(1.75)
    expect(position[1]).toBeCloseTo(1.25)
    expect(position[2]).toBe(-4)
    expect(velocity).toEqual([1, 1, 3])
  }
})

it('escapes an exact repeated vertex by one radius in either winding', () => {
  const points = [box[2], box[2], box[3], box[0], box[1], box[2]]
  for (const vertices of [points, [...points].reverse()]) {
    const wall = createPolygonBody2D(vertices, 0)
    const position: XYZ = [1, 1, 0]
    resolveParticleContact(wall, position, [0, 0, 0], 1, 0.5, 0, 0)
    const dx = position[0] - 1
    const dy = position[1] - 1
    expect(Math.hypot(Math.max(dx, 0), Math.max(dy, 0))).toBeCloseTo(0.5)
    expect(Math.hypot(dx, dy)).toBeCloseTo(0.5)
  }
})

it('splits penetration by inverse mass and reverses relative motion at the spinning contact', () => {
  const body = createPolygonBody2D(box, 2)
  body.vx = 1
  body.angularVelocity = -2
  const position: XYZ = [1.125, 0.5, 4]
  const velocity: XYZ = [-1, 0, 5]
  expect(resolveParticleContact(body, position, velocity, 1, 0.5, 0.5, 0)).toBeCloseTo(8 / 3)
  expect(position).toEqual([1.375, 0.5, 4])
  expect(body.x).toBeCloseTo(-0.125)
  expect(body.angularVelocity).toBeCloseTo(-1)
  expect(velocity[0] + body.mass * body.vx).toBeCloseTo(1)
  expect(velocity[0] - (body.vx - 0.5 * body.angularVelocity)).toBeCloseTo(1.5)
  expect(resolveParticleContact(body, position, velocity, 1, 0.5, 0.5, 0)).toBe(0)
})

it('opposes the slip induced by the normal torque without exceeding the Coulomb limit', () => {
  for (const friction of [0.1, 1]) {
    const body = createPolygonBody2D(box, 2)
    const velocity: XYZ = [-4.5, 0, -3]
    const impulse = resolveParticleContact(body, [1.5, 0.5, 0], velocity, 1, 0.5, 0, friction)
    expect(impulse).toBeCloseTo(8 / 3)
    expect(velocity[1]).toBeCloseTo(friction === 1 ? 4 / 9 : 0.1 * impulse)
    expect(velocity[1] + body.mass * body.vy).toBeCloseTo(0)
    expect(velocity[1] - (body.vy + body.angularVelocity)).toBeCloseTo(friction === 1 ? 0 : -0.4)
    expect(velocity[2]).toBe(-3)
  }
})

it('moves only the polygon against a pinned particle and leaves two fixed objects untouched', () => {
  const position: XYZ = [1.25, 0, 2]
  const velocity: XYZ = [-4, 2, 1]
  for (const mass of [0, 2]) {
    const body = createPolygonBody2D(box, mass)
    body.vx = 3
    expect(resolveParticleContact(body, position, velocity, 0, 0.5, 1, 1)).toBe(mass ? 12 : 0)
    expect(position).toEqual([1.25, 0, 2])
    expect(velocity).toEqual([-4, 2, 1])
    expect(body.x).toBe(mass ? -0.25 : 0)
    expect(body.vx).toBe(mass ? -3 : 3)
    expect(body.vy).toBe(0)
    expect(body.angularVelocity).toBe(0)
  }
})
