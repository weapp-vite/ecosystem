import { expect, it } from 'vitest'
import { createJointWorld3D } from './joints'

const dt = 1 / 120
const origin = [0, 0, 0] as const
const link = { type: 'distance', length: 2 } as const

function pair(x: number, iterations = 8) {
  const w = createJointWorld3D({ step: dt, iterations })
  const a = w.add({ position: origin, radius: 0.1, mass: 0 })
  const b = w.add({ position: [x, 0, 0], radius: 0.1 })
  return { w, a, b }
}

function advance(w: { advance: (seconds: number) => void }, steps: number) {
  for (let i = 0; i < steps; i++) {
    w.advance(dt)
  }
}

it('keeps both local hinge anchors at the same world point as the arm swings under gravity', () => {
  const w = createJointWorld3D({ step: dt, gravity: [0, -9.8, 0], iterations: 12 })
  const base = w.add({ position: [3, 1, 0], radius: 0.1, mass: 0, rotation: [0, 0, Math.PI / 2] })
  const arm = w.add({ position: [4, 2, 0], halfSize: [1, 0.1, 0.1] })
  w.addJoint(base, arm, { type: 'hinge', anchorA: [1, 0, 0], anchorB: [-1, 0, 0] })
  let drift = 0
  for (let i = 0; i < 60; i++) {
    w.advance(dt)
    const angle = arm.rotation[2]
    const [x, y, z] = arm.position
    drift = Math.max(drift, Math.hypot(x - Math.cos(angle) - 3, y - Math.sin(angle) - 2, z))
  }
  expect(drift).toBeLessThan(0.03)
  expect(arm.position[1]).toBeLessThan(1.6)
})

it('lets a hinge spin around its specified axis but arrests transverse spin', () => {
  const { w, a, b } = pair(0)
  w.addJoint(a, b, { type: 'hinge', axisA: [0, 1, 0], axisB: [0, 1, 0] })
  w.setAngularVelocity(b, [2, 3, -1])
  advance(w, 30)
  const [x, y, z] = b.angularVelocity
  expect(Math.hypot(x, z)).toBeLessThan(0.1)
  expect(y).toBeGreaterThan(2.5)
  expect(b.rotation[1]).toBeGreaterThan(0.5)
  expect(Math.hypot(...b.position)).toBeLessThan(0.01)
})

function spring(damping: number, iterations: number) {
  const { w, a, b } = pair(3, iterations)
  w.addJoint(a, b, { type: 'spring', length: 2, stiffness: 36, damping })
  advance(w, 24)
  const transient = b.position[0]
  advance(w, 216)
  const amplitude = Math.hypot(b.position[0] - 2, b.velocity[0] / 6)
  return { transient, amplitude }
}

it('dissipates spring energy with damping without multiplying the force by solver passes', () => {
  const free = spring(0, 8)
  const single = spring(5, 1)
  const many = spring(5, 16)
  expect(free.amplitude).toBeGreaterThan(0.5)
  expect(single.transient).toBeGreaterThan(2.2)
  expect(single.transient).toBeLessThan(2.9)
  expect(Math.abs(many.transient - single.transient)).toBeLessThan(0.05)
  expect(Math.max(single.amplitude, many.amplitude)).toBeLessThan(0.08)
})

it('allows slack travel, catches an outward load and releases inward motion without pushing', () => {
  const { w, a, b } = pair(1)
  w.addJoint(a, b, { type: 'rope', length: 2 })
  w.setVelocity(b, [2, 0, 0])
  advance(w, 30)
  expect(b.position[0]).toBeCloseTo(1.5, 2)
  advance(w, 60)
  expect(b.position[0]).toBeLessThan(2.03)
  expect(b.velocity[0]).toBeLessThan(0.1)
  w.move(b, [2, 0, 0])
  w.setVelocity(b, [-1, 0, 0])
  advance(w, 30)
  expect(b.position[0]).toBeCloseTo(1.75, 2)
  expect(b.velocity[0]).toBeCloseTo(-1, 2)
})

it.each([1, 3])('restores the fixed distance from an initial separation of %i', (x) => {
  const { w, a, b } = pair(x)
  w.addJoint(a, b, link)
  advance(w, 60)
  expect(Math.abs(b.position[0] - 2)).toBeLessThan(0.02)
  expect(Math.abs(b.velocity[0])).toBeLessThan(0.1)
})

it('only releases a joint in its owner and stops constraining the released body', () => {
  const { w, a, b } = pair(2)
  const other = pair(2)
  const joint = w.addJoint(a, b, link)
  other.w.addJoint(other.a, other.b, link)
  expect(other.w.removeJoint(joint)).toBe(false)
  expect(other.w.jointCount).toBe(1)
  expect(w.removeJoint(joint)).toBe(true)
  expect(w.removeJoint(joint)).toBe(false)
  w.impulse(b, [2, 0, 0])
  advance(w, 30)
  expect(b.position[0]).toBeGreaterThan(2.4)
})

it('drops only incident joints on body removal and invalidates remaining handles on clear', () => {
  const { w, a, b } = pair(2)
  const c = w.add({ position: [4, 0, 0], radius: 0.1 })
  const ab = w.addJoint(a, b, link)
  const bc = w.addJoint(b, c, link)
  const ac = w.addJoint(a, c, { type: 'rope', length: 4 })
  w.remove(b)
  expect(w.jointCount).toBe(1)
  expect(w.removeJoint(ab)).toBe(false)
  expect(w.removeJoint(bc)).toBe(false)
  expect(() => w.addJoint(a, b, link)).toThrow()
  w.clear()
  expect(w.jointCount).toBe(0)
  expect(w.removeJoint(ac)).toBe(false)
})

it('sleeps a resting link and transfers an impulse to its sleeping partner only', () => {
  const w = createJointWorld3D({ step: dt, sleep: { delay: 0.05 } })
  const a = w.add({ position: origin, radius: 0.1 })
  const b = w.add({ position: [2, 0, 0], radius: 0.1 })
  const isolated = w.add({ position: [5, 0, 0], radius: 0.1 })
  w.addJoint(a, b, link)
  advance(w, 30)
  expect(a.sleeping && b.sleeping && isolated.sleeping).toBe(true)
  w.impulse(a, [-2, 0, 0])
  advance(w, 12)
  expect(a.sleeping || b.sleeping).toBe(false)
  expect(b.velocity[0]).toBeLessThan(-0.5)
  expect(isolated.sleeping).toBe(true)
})

it('rejects invalid endpoints and nonphysical parameters without registering a joint', () => {
  const { w, a, b } = pair(2)
  const foreign = pair(2).b
  expect(() => w.addJoint(b, b, link)).toThrow()
  expect(() => w.addJoint(a, foreign, link)).toThrow()
  expect(() => w.addJoint(foreign, b, link)).toThrow()
  expect(() => w.addJoint(a, b, { type: 'distance', length: Number.NaN })).toThrow()
  expect(() => w.addJoint(a, b, { type: 'rope', length: -1 })).toThrow()
  expect(() => w.addJoint(a, b, { type: 'spring', length: 2, stiffness: Infinity, damping: 1 })).toThrow()
  expect(() => w.addJoint(a, b, { type: 'hinge', anchorB: [0, Number.NaN, 0] })).toThrow()
  expect(() => w.addJoint(a, b, { type: 'hinge', axisA: [Infinity, 0, 0] })).toThrow()
  expect(w.jointCount).toBe(0)
})

it('keeps geometric queries independent of collision filtering until the last binding is gone', () => {
  const { w, a, b } = pair(0.1)
  const first = w.addJoint(a, b, { type: 'rope', length: 1 })
  const second = w.addJoint(b, a, { type: 'rope', length: 1 })
  expect(w.intersects(a, b)).toBe(true)
  w.removeJoint(first)
  w.advance(dt)
  expect(b.position[0]).toBeCloseTo(0.1)
  w.removeJoint(second)
  w.addJoint(a, b, { type: 'rope', length: 1, collideConnected: true })
  w.advance(dt)
  expect(b.position[0]).toBeCloseTo(0.2)
})

it('wakes a suspended body when its static pivot moves and releases it when the pivot disappears', () => {
  const w = createJointWorld3D({ step: dt, gravity: [0, -9.8, 0], sleep: { delay: 0.05 } })
  const pin = w.add({ position: origin, radius: 0.1, mass: 0 })
  const load = w.add({ position: [0, -2, 0], radius: 0.1 })
  w.addJoint(pin, load, link)
  advance(w, 20)
  expect(load.sleeping).toBe(true)
  w.move(pin, [0, 1, 0])
  expect(load.sleeping).toBe(false)
  advance(w, 20)
  expect(load.position[1]).toBeCloseTo(-1)
  w.remove(pin)
  advance(w, 12)
  expect(load.position[1]).toBeLessThan(-1.04)
})

it('shares a distance correction by inverse mass and conserves momentum between free bodies', () => {
  const w = createJointWorld3D({ step: dt })
  const a = w.add({ position: origin, radius: 0.1, mass: 3 })
  const b = w.add({ position: [4, 0, 0], velocity: [4, 0, 0], radius: 0.1 })
  w.addJoint(a, b, link)
  w.advance(dt)
  expect(b.position[0] - a.position[0]).toBeCloseTo(2)
  expect(a.position[0]).toBeCloseTo(0.5 + dt)
  expect(a.velocity[0]).toBeCloseTo(1)
  expect(b.velocity[0]).toBeCloseTo(1)
})

it('damps transverse motion at coincident anchors for a zero-rest spring', () => {
  const { w, a, b } = pair(0)
  w.addJoint(a, b, { type: 'spring', length: 0, stiffness: 0, damping: 120 })
  w.setVelocity(b, [0, 2, 0])
  w.move(b, [0, -2 * dt, 0])
  w.advance(dt)
  expect(b.velocity[1]).toBeCloseTo(1)
  expect(b.velocity[0]).toBe(0)
})
