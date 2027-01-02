import type { XYZ } from '../3d/rotationTypes'
import type { ContinuousHullSpec } from '../physicsAdvanced'
import { describe, expect, it } from 'vitest'
import { createAdvancedWorld3D } from '../physicsAdvanced'

const step = 1 / 60
const config = { step, gravity: [0, 0, 0] as const }
function cube(r = 0.1): XYZ[] {
  return Array.from({ length: 8 }, (_, i) => [i & 1 ? r : -r, i & 2 ? r : -r, i & 4 ? r : -r])
}
function shot(position: number, speed: number): ContinuousHullSpec {
  return { points: cube(), position: [position, 0, 0], velocity: [speed, 0, 0], restitution: 1, continuous: true, friction: 0 }
}
const face = { positions: [0, -4, -4, 0, 4, -4, 0, 0, 5], indices: [0, 1, 2], restitution: 1 }

describe('continuous spatial world', () => {
  it('stops at the exact time a convex projectile reaches a thin mesh, then advances the reflected remainder', () => {
    for (const sign of [-1, 1]) {
      const w = createAdvancedWorld3D(config)
      w.addMesh(face)
      const pellet = w.addHull(shot(-2 * sign, 240 * sign))
      w.step()
      expect(w.impacts).toHaveLength(1)
      expect(w.impacts[0]?.fraction).toBeCloseTo(0.475, 8)
      expect(w.impacts[0]?.triangle).toBe(0)
      expect(pellet.velocity[0]).toBeCloseTo(-240 * sign)
      expect(pellet.position[0]).toBeCloseTo(-2.2 * sign, 7)
      expect(w.constraints.limited).toBe(0)
      w.reset()
      expect(w.impacts).toHaveLength(0)
      w.advance(step / 2)
      expect(w.tick).toBe(0)
      w.advance(step / 2)
      expect(pellet.position[0]).toBeCloseTo(-2.2 * sign)
    }
  })
  it('does not impart spin when a moving wall strikes a face across an asymmetric triangle seam', () => {
    for (const sign of [-1, 1]) {
      for (const y of [-0.04, 0, 0.15]) {
        const w = createAdvancedWorld3D(config)
        w.addMesh({
          positions: [0, -4, -4, 0, 4, -4, 0, 4, 4, 0, -4, 4],
          indices: [0, 1, 2, 0, 2, 3],
          restitution: 1,
          velocity: [sign * 240, 0, 0],
          position: [-sign * 2, 0, 0],
          continuous: true,
        })
        const b = w.addHull({ points: cube(), position: [0, y, 0], restitution: 1, friction: 0 })
        w.step()
        expect(w.impacts).toHaveLength(1)
        expect(w.impacts[0]?.point[1]).toBeCloseTo(y, 9)
        expect(b.velocity[0]).toBeCloseTo(480 * sign, 7)
        expect(Math.hypot(...b.angularVelocity)).toBeLessThan(1e-7)
      }
    }
  })
  it('uses relative motion for both moving hulls and preserves center of mass', () => {
    const w = createAdvancedWorld3D(config)
    const a = w.addHull(shot(-2, 210))
    const b = w.addHull({ ...shot(2, -90), continuous: false })
    w.step()
    expect(w.impacts[0]!.fraction).toBeCloseTo(3.8 / 5)
    expect(a.velocity[0]).toBeCloseTo(-90)
    expect(b.velocity[0]).toBeCloseTo(210)
    expect(a.position[0] + b.position[0]).toBeCloseTo(2)
    expect(w.strongest?.impulse).toBeCloseTo(300)
  })
  it('orders multiple impacts within one step; at the cap it holds the untested motion instead of tunnelling', () => {
    for (const maxImpacts of [1, 12]) {
      const w = createAdvancedWorld3D({ ...config, maxImpacts })
      w.addMesh({ ...face, position: [1, 0, 0] })
      w.addMesh({ ...face, position: [-1, 0, 0] })
      const b = w.addHull(shot(0, 240))
      w.step()
      expect(Math.abs(b.position[0])).toBeLessThanOrEqual(0.90000001)
      if (maxImpacts === 1) {
        expect(w.constraints.limited).toBe(1)
        expect(w.impacts).toHaveLength(1)
      }
      else {
        expect(w.impacts).toHaveLength(2)
        expect(w.impacts[0]!.fraction).toBeLessThan(w.impacts[1]!.fraction)
        expect(b.position[0]).toBeCloseTo(0.4)
        expect(w.constraints.limited).toBe(0)
      }
    }
  })
  it('detects rotation-only transit even though both endpoint poses are clear', () => {
    const w = createAdvancedWorld3D(config)
    w.addHull({
      points: cube(1).map(([x, y, z]) => [x * 2, y * 0.05, z * 0.1]),
      mass: 1,
      angularVelocity: [0, 0, Math.PI / step],
      continuous: true,
    })
    w.addHull({ points: cube(0.12), mass: 0, position: [0, 1.4, 0] })
    w.step()
    expect(w.impacts[0]?.fraction).toBeGreaterThan(0.2)
    expect(w.impacts[0]?.fraction).toBeLessThan(0.5)
    expect(w.impacts[0]!.impulse).toBeGreaterThan(0)
  })
  it('does not count a separating initial touch; a fast contact can fracture and deactivate a joint until reset', () => {
    const w = createAdvancedWorld3D(config)
    const wall = w.addMesh(face)
    const b = w.addHull({ ...shot(-0.1, -120), breakImpulse: 10 })
    const j = w.addJoint(b, wall, { type: 'rope', length: 20, collideConnected: true })
    w.step()
    expect(w.impacts).toHaveLength(0)
    expect(w.fragmentCount).toBe(0)
    w.setVelocity(b, [240, 0, 0])
    w.step()
    expect(w.fragmentCount).toBe(12)
    expect(w.constraints.joints).toBe(0)
    w.reset()
    expect(w.constraints.joints).toBe(1)
    expect(w.fragmentCount).toBe(0)
    expect(w.removeJoint(j)).toBe(true)
  })
  it('treats linked colliders as excluded until removal and rejects foreign endpoints', () => {
    const w = createAdvancedWorld3D(config)
    const other = createAdvancedWorld3D(config)
    const wall = w.addMesh(face)
    const a = w.addHull(shot(-2, 240))
    expect(() => w.addJoint(a, other.addMesh(face), { type: 'distance', length: 2 })).toThrow('Unknown')
    const j = w.addJoint(a, wall, { type: 'rope', length: 10 })
    w.step()
    expect(a.position[0]).toBeCloseTo(2)
    expect(w.impacts).toHaveLength(0)
    w.removeJoint(j)
    w.reset()
    w.step()
    expect(a.position[0]).toBeLessThan(-2)
    expect(w.impacts).toHaveLength(1)
  })
  it('retains a single overload event across a multi-step draw and reactivates on reset only', () => {
    const w = createAdvancedWorld3D(config)
    const pin = w.addHull({ points: cube(), mass: 0 })
    const b = w.addHull(shot(1, 20))
    const j = w.addJoint(pin, b, { type: 'rope', length: 1, breakImpulse: 10 })
    w.advance(3 * step)
    expect(w.jointBreaks).toHaveLength(1)
    expect(w.jointBreaks[0]).toMatchObject({ tick: 1, impulse: 20 })
    expect(j.broken).toBe(true)
    expect(w.constraints.joints).toBe(0)
    expect(b.velocity[0]).toBe(20)
    w.step()
    expect(w.jointBreaks).toHaveLength(0)
    w.reset()
    expect(j.broken).toBe(false)
    expect(w.constraints.joints).toBe(1)
    w.remove(pin)
    w.reset()
    expect(w.constraints.joints).toBe(0)
    w.clear()
    w.dispose()
    expect(() => w.addJoint(pin, b, { type: 'rope', length: 1 })).toThrow('disposed')
  })
})
