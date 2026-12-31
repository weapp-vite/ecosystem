import { describe, expect, it } from 'vitest'
import { createCachedRigidWorld2D, createGridRigidWorld2D } from './rigidWorld'

const circle = { shape: 'circle', x: 0, y: 0, radius: 1 } as const
const dt = 1 / 60

describe('fixed-step candidate cache', () => {
  it('rechecks a newly reached body after projection crosses multiple cells', () => {
    const w = createCachedRigidWorld2D({ cellSize: 2, padding: 0.1, iterations: 1 })
    const wall = w.add({ shape: 'box', x: -1, y: 0, width: 20, height: 40, mass: 0 })
    const a = w.add(circle)
    const b = w.add({ ...circle, x: 11 })
    w.advance(dt)
    expect(w.cache.repairs).toBeGreaterThan(0)
    expect(b.x).toBeGreaterThan(11)
    expect(b.x - a.x).toBeCloseTo(2)
    w.remove(wall)
    expect(w.raycast(0, 0, 15, 0)?.body).toBe(a)
    w.move(a, 50, 0)
    expect(w.raycast(0, 0, 15, 0)?.body).toBe(b)
  })

  it('propagates a new impulse through a previously resting tangent contact', () => {
    const w = createCachedRigidWorld2D({ cellSize: 4 })
    const left = w.add({ ...circle, restitution: 1 })
    const center = w.add({ ...circle, x: 2, restitution: 1 })
    const right = w.add({ ...circle, x: 5, vx: -60, restitution: 1 })
    w.advance(dt)
    expect([left.vx, center.vx, right.vx]).toEqual([-60, 0, 0])
    expect(w.cache.manifolds).toBeGreaterThan(0)
    expect(w.cache.builds).toBe(1)
    expect(w.cache.reuses).toBeGreaterThan(0)
  })

  it('leaves settled pairs alone while an independent island is correcting positions', () => {
    const w = createCachedRigidWorld2D({ cellSize: 4, padding: 1 })
    const still = w.add(circle)
    w.add({ ...circle, x: 2 })
    for (const x of [20, 21, 22]) {
      w.add({ ...circle, x })
    }
    w.advance(dt)
    expect(still.x).toBe(0)
    expect(w.cache.skipped).toBeGreaterThan(0)
    expect(w.cache.reuses).toBe(3)
    w.clear()
    expect(w.cache.skipped).toBe(0)
    const live = w.add({ ...circle, x: 1 })
    w.advance(dt)
    expect(w.raycast(-4, 0, 4, 0)?.body).toBe(live)
  })

  it('keeps filters, sensor events and rotation fresh across substeps', () => {
    const phases: string[] = []
    const w = createCachedRigidWorld2D({ cellSize: 5, onContact: phase => phases.push(phase) })
    const rotor = w.add({ shape: 'box', width: 8, height: 1, x: -5, y: -5, sensor: true, mass: 0 })
    const ball = w.add({ ...circle, x: -5, y: -2 })
    w.advance(dt)
    w.setAngle(rotor, Math.PI / 2)
    w.advance(2 * dt)
    expect(w.raycast(-5, -10, -5, 0)?.body).toBe(rotor)
    w.setFilter(ball, { mask: 0 })
    w.advance(dt)
    expect(phases).toEqual(['begin', 'stay', 'end'])
  })

  it('keeps negative-boundary tangencies and filters distant hash aliases', () => {
    const w = createCachedRigidWorld2D({ cellSize: 2, padding: 0 })
    w.add({ ...circle, x: -Number.EPSILON, sensor: true })
    w.add({ ...circle, x: 2 })
    w.add({ ...circle, x: 128 })
    w.advance(dt)
    expect(w.stats.contacts).toBe(1)
  })

  it('matches exhaustive sensor pairs across motion, changing rotations and oversized shapes', () => {
    const w = createCachedRigidWorld2D({ cellSize: 6, padding: 0.75 })
    const bodies = Array.from({ length: 80 }, (_, i) => w.add({
      ...(i % 2 ? { shape: 'box' as const, width: i % 7 + 2, height: 3 } : { shape: 'circle' as const, radius: 2 }),
      sensor: true,
      x: (i % 10 - 5) * 5,
      y: (Math.floor(i / 10) - 4) * 4,
      vx: i % 5 - 2,
      vy: i % 3 - 1,
      angularVelocity: 1.7,
    }))
    for (let frame = 0; frame < 20; frame++) {
      w.advance(dt)
      let contacts = 0
      for (let i = 0; i < bodies.length; i++) {
        for (let j = 0; j < i; j++) {
          if (w.intersects(bodies[i]!, bodies[j]!)) {
            contacts++
          }
        }
      }
      expect(w.stats.contacts).toBe(contacts)
    }
  })

  it('bounds dense pair storage without dropping events or bypassing constraints', () => {
    let begins = 0
    const w = createCachedRigidWorld2D({ cellSize: 3, onContact(phase) {
      if (phase === 'begin') {
        begins++
      }
    } })
    for (let i = 0; i < 64; i++) {
      w.add({ ...circle, sensor: true })
    }
    w.advance(dt)
    expect(begins).toBe(64 * 63 / 2)
    expect(w.cache.fallbacks).toBe(1)
    w.clear()
    const a = w.add({ ...circle, mass: 0 })
    const b = w.add({ ...circle, x: 10 })
    const rope = w.addJoint(a, b, { type: 'rope', length: 5 })
    w.advance(dt)
    expect(b.x).toBeCloseTo(5)
    expect(w.cache.fallbacks).toBeGreaterThan(0)
    w.removeJoint(rope)
    w.advance(dt)
    expect(w.cache.builds).toBe(1)
  })

  it('agrees with the exact grid for isolated rotating impacts, CCD and separated contacts', () => {
    function trace(cached: boolean) {
      const w = (cached ? createCachedRigidWorld2D : createGridRigidWorld2D)({ cellSize: 9 })
      const a = w.add({ shape: 'box', width: 8, height: 2, x: 0, y: 0, angularVelocity: 1.2, angle: 0.4 })
      const b = w.add({ ...circle, x: -5, vx: 18, friction: 0.2 })
      w.add({ shape: 'box', width: 1, height: 100, x: 140, y: 0, mass: 0 })
      const bullet = w.add({ ...circle, x: 100, vx: 3000, bullet: true, restitution: 1 })
      w.advance(dt)
      return [a, b, bullet].map(body => [body.x, body.y, body.vx, body.vy, body.angularVelocity])
    }
    expect(trace(true)).toEqual(trace(false))
    expect(() => createCachedRigidWorld2D({ cellSize: 9, padding: -1 })).toThrow(RangeError)
  })
})
