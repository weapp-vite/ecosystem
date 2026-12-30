import type { RotatingBody3D } from './rotationTypes'
import { expect, it } from 'vitest'
import { createRotatingWorld3D } from './rotatingWorld'

const halfSize = [1, 2, 3] as const
const origin = [0, 0, 0] as const
const dt = 1 / 60

it('rejects skew rods separated only by their edge cross axis and admits them after translation', () => {
  const w = createRotatingWorld3D()
  const rod = [2, 0.1, 0.1] as const
  const a = w.add({ position: origin, halfSize: rod })
  const b = w.add({ position: [0, 0.22, -0.22], halfSize: rod, rotation: [0, -Math.asin(1 / Math.sqrt(3)), Math.PI / 4] })
  expect(w.intersects(a, b)).toBe(false)
  expect(w.intersects(b, a)).toBe(false)
  w.move(b, [0, 0.18, -0.18])
  expect(w.intersects(a, b)).toBe(true)
  w.advance(dt)
  expect(b.position[1]).toBeGreaterThan(0.18)
})

it('reindexes rotated boxes, rejects empty AABB corners and resolves a sphere against a tilted face', () => {
  const w = createRotatingWorld3D()
  const bar = w.add({ position: origin, halfSize: [2, 0.2, 0.2], mass: 0 })
  const point = [1, 1, 0] as const
  expect(w.query(point, point)).toEqual([])
  w.setRotation(bar, [0, 0, Math.PI / 4])
  expect(w.query(point, point)).toEqual([bar])
  const ball = w.add({ position: [-1, 1, 0], radius: 0.2 })
  expect(w.intersects(bar, ball)).toBe(false)
  w.move(ball, [-0.23, 0.23, 0])
  w.advance(dt)
  expect(ball.position[1]).toBeCloseTo(0.4 * Math.SQRT1_2)
  expect(ball.position[0]).toBeCloseTo(-ball.position[1])
  expect(bar.position).toEqual(origin)
})

it('transforms anisotropic principal inertia and applies torque relative to a translated center', () => {
  const w = createRotatingWorld3D()
  const b = w.add({ position: [8, 4, 2], halfSize, mass: 3, rotation: [0, 0, Math.PI / 2] })
  expect(b.inertia).toEqual([13, 10, 5])
  w.impulse(b, [0, 0, 10], [8, 5, 2])
  expect(b.angularMomentum).toEqual([10, 0, 0])
  expect(b.angularVelocity[0]).toBeCloseTo(1)
  expect(b.velocity[2]).toBeCloseTo(10 / 3)
  w.impulse(b, [1, 0, 0])
  expect(b.angularMomentum).toEqual([10, 0, 0])
  const sphere = w.add({ position: origin, radius: 2, mass: 5 })
  expect(sphere.inertia).toEqual([8, 8, 8])
  w.setAngularVelocity(sphere, [0, 0, 3])
  w.advance(dt)
  expect(sphere.rotation[2]).toBeCloseTo(3 * dt)
})

function energy(b: RotatingBody3D) {
  return b.angularMomentum.reduce((sum, x, i) => sum + x * b.angularVelocity[i]!, 0) / 2
}

it('keeps free world angular momentum and bounded rotational energy while the local axes turn', () => {
  const w = createRotatingWorld3D({ step: 1 / 120 })
  const b = w.add({ position: origin, halfSize, angularVelocity: [1, 2, 3] })
  const momentum = [...b.angularMomentum]
  const initial = energy(b)
  for (let i = 0; i < 1200; i++) {
    w.advance(1 / 120)
  }
  expect(b.angularMomentum).toEqual(momentum)
  expect(Math.abs(energy(b) / initial - 1)).toBeLessThan(0.001)
  expect(b.angularVelocity).not.toEqual([1, 2, 3])
})

it('avoids spin on centered face contacts and creates spin on an overhanging impact', () => {
  for (const x of [0, 1.5]) {
    const w = createRotatingWorld3D()
    const floor = w.add({ position: [0, -1, 0], halfSize: [1, 1, 8], mass: 0, restitution: 1 })
    const b = w.add({ position: [x, 1, 0], halfSize: [1, 1, 1], velocity: [0, -2, 0], restitution: 1, friction: 0 })
    w.advance(dt)
    if (x === 0) {
      expect(Math.hypot(...b.angularVelocity)).toBeLessThan(1e-9)
      expect(b.velocity[1]).toBeCloseTo(2)
    }
    else {
      expect(b.angularVelocity[2]).toBeLessThan(-0.1)
    }
    expect(floor.angularVelocity).toEqual(origin)
  }
})

it('rejects stale handles and invalid changes without corrupting a live pose', () => {
  const w = createRotatingWorld3D()
  const b = w.add({ position: origin, halfSize })
  expect(() => w.setRotation(b, [1, Number.NaN, 2])).toThrow(RangeError)
  expect(b.rotation).toEqual(origin)
  w.clear()
  expect(w.size).toBe(0)
  expect(() => w.impulse(b, [1, 0, 0])).toThrow()
})

function towers() {
  const w = createRotatingWorld3D({ gravity: [0, -9.8, 0], sleep: true })
  const floor = w.add({ position: [0, -0.5, 0], halfSize: [10, 0.5, 10], mass: 0 })
  const stack = (x: number) => Array.from({ length: 5 }, (_, i) => w.add({ halfSize: [0.5, 0.5, 0.5], position: [x, i + 0.5, 0] }))
  const left = stack(-2)
  const right = stack(2)
  for (let i = 0; i < 180; i++) {
    w.advance(dt)
  }
  return { w, floor, left, right }
}

it('resists a closing corner even when the contact centroid is stationary', () => {
  const w = createRotatingWorld3D()
  w.add({ position: [0, -1, 0], halfSize: [4, 1, 4], mass: 0 })
  const box = w.add({ position: [0, 0.5, 0], halfSize: [0.5, 0.5, 0.5], rotation: [0, 0, -dt], angularVelocity: [0, 0, 1], friction: 0 })
  w.advance(dt)
  expect(box.velocity[1]).toBeGreaterThan(0.05)
  expect(Math.abs(box.angularVelocity[2])).toBeLessThan(0.8)
})

it('sleeps five levels without lateral drift, wakes just the struck stack and falls on support removal', () => {
  const { w, floor, left, right } = towers()
  for (const [i, box] of left.entries()) {
    expect(box.position[0]).toBeCloseTo(-2, 6)
    expect(box.position[1]).toBeCloseTo(i + 0.5, 1)
    expect(box.sleeping).toBe(true)
    expect(box.velocity).toEqual(origin)
  }
  w.advance(dt)
  expect(w.stats.candidatePairs).toBe(0)
  w.impulse(left[4]!, [2, 0, 0])
  expect(left.every(b => !b.sleeping)).toBe(true)
  expect(right.every(b => b.sleeping)).toBe(true)
  const y = right[0]!.position[1]
  w.remove(floor)
  expect(right.every(b => !b.sleeping)).toBe(true)
  w.advance(dt)
  expect(right[0]!.position[1]).toBeLessThan(y)
})

it('propagates ball impacts and wakes after removing a sleeping dynamic support', () => {
  const { w, left, right } = towers()
  w.add({ radius: 0.25, position: [-3, 4.5, 0], velocity: [18, 0, 0] })
  w.advance(dt)
  expect(left.every(b => !b.sleeping)).toBe(true)
  expect(right.every(b => b.sleeping)).toBe(true)
  w.remove(right[0]!)
  expect(right[4]!.sleeping).toBe(false)
  expect(w.remove(right[0]!)).toBe(false)
})

it('does not sleep unsupported bodies under gravity or suppress explicit changes', () => {
  const w = createRotatingWorld3D({ gravity: [0, -0.01, 0], sleep: { delay: 0.02 } })
  const ball = w.add({ radius: 1, position: origin })
  w.add({ halfSize: [1, 5, 5], position: [-2, 0, 0], mass: 0 })
  w.advance(3 * dt)
  expect(ball.sleeping).toBe(false)
  const free = createRotatingWorld3D({ sleep: { delay: 0.02 } })
  const b = free.add({ radius: 1, position: origin })
  free.advance(3 * dt)
  expect(b.sleeping).toBe(true)
  free.setAngularVelocity(b, [1, 0, 0])
  free.advance(dt)
  expect(b.rotation[0]).toBeCloseTo(dt)
  free.setAngularVelocity(b, origin)
  free.advance(3 * dt)
  expect(b.sleeping).toBe(true)
  free.wake(b)
  expect(b.sleeping).toBe(false)
})

it('rests an elastic body under gravity but preserves real impacts and the explicit zero threshold', () => {
  for (const threshold of [undefined, 0]) {
    const w = createRotatingWorld3D({ gravity: [0, -9.8, 0], sleep: true, ...(threshold === undefined ? {} : { bounceThreshold: threshold }) })
    w.add({ position: [0, -0.5, 0], halfSize: [4, 0.5, 4], mass: 0, restitution: 1 })
    const b = w.add({ position: [0, 0.5, 0], halfSize: [0.5, 0.5, 0.5], restitution: 1 })
    for (let i = 0; i < 240; i++) {
      w.advance(dt)
    }
    expect(b.sleeping).toBe(threshold === undefined)
    w.setVelocity(b, [0, -3, 0])
    w.advance(dt)
    expect(b.velocity[1]).toBeGreaterThan(3)
  }
  expect(() => createRotatingWorld3D({ bounceThreshold: -1 })).toThrow(RangeError)
})
