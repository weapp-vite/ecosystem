import type { RigidBody2D } from './rigidTypes'
import { describe, expect, it } from 'vitest'
import { createRigidWorld2D } from './rigidWorld'

const ball = { shape: 'circle', x: 0, y: 0, radius: 1 } as const
const step = 1 / 60

describe('rigid world interactions', () => {
  it('counts first-pass contacts per fixed step without carrying previous frames', () => {
    const w = createRigidWorld2D({ step: 0.125, gravityY: 4 })
    w.add(ball)
    w.add({ ...ball, mass: 0, y: 2 })
    w.add({ ...ball, mask: 0 })
    w.advance(0.25)
    expect(w.stats).toEqual({ steps: 2, candidatePairs: 2, contacts: 2 })
    w.advance(0.0625)
    expect(w.stats).toEqual({ steps: 0, candidatePairs: 0, contacts: 0 })
    w.advance(0.0625)
    expect(w.stats.steps).toBe(1)
    w.clear()
    expect(w.stats.steps).toBe(0)
  })

  it('requires mutual filters, including high bits and changes during contact', () => {
    const events: string[] = []
    const w = createRigidWorld2D({ onContact: type => events.push(type) })
    const a = w.add({ ...ball, category: 0x80000000, mask: 2 })
    const b = w.add({ ...ball, x: 1, mass: 0, category: 2, mask: 1 })
    w.advance(step)
    expect(a.x).toBe(0)
    expect(w.intersects(a, b)).toBe(true)
    w.setFilter(b, { mask: 0x80000000 })
    w.advance(step)
    expect(a.x).toBe(-1)
    w.setFilter(a, { mask: 0 })
    w.advance(step)
    expect(events).toEqual(['begin', 'end'])
    expect(() => w.setFilter(a, { category: 3, mask: 1.5 })).toThrow(RangeError)
    expect(a.category).toBe(0x80000000)
  })

  it('deduplicates by fixed step, not by frame or solver iteration, while a sensor is crossed', () => {
    const events: string[] = []
    const w = createRigidWorld2D({ step: 0.25, iterations: 8, onContact(phase, a, b) {
      expect(a.sensor).toBe(true)
      expect(b.sensor).toBe(false)
      events.push(phase)
    } })
    w.add({ ...ball, mass: 0, sensor: true })
    const moving = w.add({ ...ball, x: -4, vx: 8 })
    w.advance(1)
    expect(events).toEqual(['begin', 'stay', 'stay', 'end'])
    expect(moving).toMatchObject({ x: 4, vx: 8 })
  })

  it('can remove or clear from callbacks without reporting stale pairs or executing further steps', () => {
    const events: string[] = []
    const w = createRigidWorld2D({ onContact(phase, a) {
      events.push(phase)
      if (events.length === 1) {
        w.remove(a)
      }
      else {
        w.clear()
        w.add({ ...ball, vx: 60 })
      }
    } })
    const first = w.add({ ...ball, sensor: true })
    w.add({ ...ball, sensor: true })
    w.add({ ...ball, sensor: true })
    w.advance(4 * step)
    expect(events).toEqual(['begin', 'begin'])
    expect(w.size).toBe(1)
    expect(w.query({ x: -1, y: 0, width: 0, height: 0 })[0]?.x).toBe(0)
    expect(() => w.wake(first)).toThrow()
  })

  it('rests under gravity without spurious separation and wakes on loss of support', () => {
    for (const change of ['move', 'remove', 'filter']) {
      const events: string[] = []
      const w = createRigidWorld2D({ gravityY: 60, sleep: { delay: step * 2 }, onContact: phase => events.push(phase) })
      const b = w.add(ball)
      const floor = w.add({ ...ball, mass: 0, y: 2 })
      w.advance(3 * step)
      expect(b.sleeping).toBe(true)
      expect(events).toEqual(['begin', 'stay', 'stay'])
      if (change === 'remove') {
        w.remove(floor)
      }
      else if (change === 'move') {
        w.move(floor, 100, 2)
      }
      else {
        w.setFilter(floor, { mask: 0 })
      }
      w.advance(step)
      expect(b.sleeping).toBe(false)
      expect(b.y).toBeGreaterThan(0)
      expect(events.includes('end')).toBe(change !== 'remove')
    }
  })

  it('sleeps a stack together and wakes the top when its support is removed', () => {
    const w = createRigidWorld2D({ gravityY: 420, sleep: { delay: 0.45, speed: 2 }, iterations: 16 })
    const box = { shape: 'box', width: 38, height: 38, x: 0 } as const
    const floor = w.add({ ...box, y: 339, mass: 0 })
    const stack = Array.from({ length: 4 }, (_, i) => w.add({ ...box, y: 297 - i * 41 }))
    const isolated = w.add({ ...box, x: 100, y: 301 })
    w.add({ ...box, x: 100, y: 339, mass: 0 })
    for (let i = 0; i < 180; i++) {
      w.advance(step)
    }
    expect(stack.every(b => b.sleeping)).toBe(true)
    expect(JSON.parse(JSON.stringify(stack))).toMatchObject(stack.map(() => ({ sleeping: true })))
    const top = stack[3]!
    const previous = top.y
    w.remove(floor)
    w.advance(step)
    expect(top.y).toBeGreaterThan(previous)
    expect(stack.every(b => !b.sleeping)).toBe(true)
    expect(isolated.sleeping).toBe(true)
  })

  it('wakes on impact and applies torque only for off-center impulses', () => {
    const w = createRigidWorld2D({ sleep: { delay: step } })
    const target = w.add(ball)
    w.advance(step)
    expect(target.sleeping).toBe(true)
    w.add({ ...ball, x: -2.5, vx: 60 })
    w.advance(step)
    expect(target.vx).toBeGreaterThan(0)
    expect(target.sleeping).toBe(false)
    w.clear()
    const rotating = w.add(ball)
    w.advance(step)
    w.impulse(rotating, 1, 0, { x: 0, y: 1 })
    expect(rotating.sleeping).toBe(false)
    w.advance(step)
    expect(rotating.angle).toBeCloseTo(-2 * step)
    w.setAngularVelocity(rotating, 3)
    w.advance(step)
    expect(rotating.angle).toBeCloseTo(step)
  })

  it('filters nearest hits and reuses output for exact rotated point queries', () => {
    const w = createRigidWorld2D()
    const zone = w.add({ ...ball, sensor: true, category: 1 })
    const solid = w.add({ shape: 'box', width: 2, height: 2, x: 4, y: 0, category: 2, angle: Math.PI / 4 })
    expect(w.raycast(-2, 0, 8, 0)?.body).toBe(zone)
    expect(w.raycast(-2, 0, 8, 0, { includeSensors: false })?.body).toBe(solid)
    expect(w.raycast(-2, 0, 8, 0, { mask: 2 })?.body).toBe(solid)
    const out: RigidBody2D[] = [zone]
    expect(w.query({ x: 5, y: 1, width: 0, height: 0 }, out)).toBe(out)
    expect(out).toEqual([])
    expect(w.query({ x: 5.2, y: 0, width: 0, height: 0 }, out)).toEqual([solid])
  })

  it('does not report sensors behind a solid barrier or filtered bullets', () => {
    const events: boolean[] = []
    const w = createRigidWorld2D({ onContact: (_, a, b) => events.push(a.sensor || b.sensor) })
    w.add({ ...ball, bullet: true, vx: 1200 })
    w.add({ ...ball, x: 4, mass: 0, mask: 0 })
    w.add({ ...ball, x: 8, mass: 0, restitution: 1 })
    w.add({ ...ball, x: 12, mass: 0, sensor: true })
    w.advance(step)
    expect(events).toEqual([false])
  })
})
