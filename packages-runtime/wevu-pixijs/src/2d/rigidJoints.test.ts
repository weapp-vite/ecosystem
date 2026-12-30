import { describe, expect, it } from 'vitest'
import { createRigidWorld2D } from './rigidWorld'

const step = 1 / 60

describe('rigid body joints', () => {
  it('pins rotated local anchors while allowing rotation about the hinge', () => {
    const world = createRigidWorld2D({ step })
    const a = world.add({ shape: 'circle', radius: 1, x: 0, y: 0, mass: 0, angle: Math.PI / 2 })
    const b = world.add({ shape: 'box', width: 4, height: 2, x: 0, y: 6, angle: Math.PI / 2, vx: 6 })
    world.addJoint(a, b, { type: 'hinge', anchorA: { x: 4, y: 0 }, anchorB: { x: -2, y: 0 } })
    world.advance(step)
    expect(b.x - 2 * Math.cos(b.angle)).toBeCloseTo(0)
    expect(b.y - 2 * Math.sin(b.angle)).toBeCloseTo(4)
    expect(b.angularVelocity).toBeLessThan(0)
    expect(b.vx + 2 * Math.sin(b.angle) * b.angularVelocity).toBeCloseTo(0)
  })

  it('only arrests outward motion when the rope is taut and releases it on removal', () => {
    const world = createRigidWorld2D({ step })
    const a = world.add({ shape: 'circle', radius: 1, x: 0, y: 0, mass: 0 })
    const b = world.add({ shape: 'circle', radius: 1, x: 4, y: 0, vx: 60 })
    const rope = world.addJoint(a, b, { type: 'rope', length: 5.5 })
    world.advance(step)
    expect(b.x).toBeCloseTo(5)
    expect(b.vx).toBeCloseTo(60)
    world.advance(step)
    expect(b.x).toBeCloseTo(5.5)
    expect(b.vx).toBeCloseTo(0)
    world.impulse(b, -60, 0)
    world.advance(step)
    expect(b.x).toBeCloseTo(4.5)
    expect(world.removeJoint(rope)).toBe(true)
    world.impulse(b, 180, 0)
    world.advance(step)
    expect(b.x).toBeCloseTo(6.5)
  })

  it('applies spring forces once per step and conserves linear momentum', () => {
    function simulate(iterations: number, damping: number) {
      const world = createRigidWorld2D({ step, iterations })
      const a = world.add({ shape: 'circle', radius: 1, x: 0, y: 0, mass: 2 })
      const b = world.add({ shape: 'circle', radius: 1, x: 8, y: 0, vx: 3 })
      world.addJoint(a, b, { type: 'spring', length: 4, stiffness: 30, damping, anchorB: { x: 0, y: 1 } })
      world.advance(step)
      expect(a.vx).toBeGreaterThan(0)
      expect(2 * a.vx + b.vx).toBeCloseTo(3)
      expect(b.angularVelocity).toBeGreaterThan(0)
      return a.vx
    }
    const undamped = simulate(1, 0)
    expect(simulate(8, 0)).toBeCloseTo(undamped)
    // 高拉伸时一个子步内就能转为回缩，阻尼应降低回缩速度，而非增大弹力。
    expect(simulate(8, 10)).toBeLessThan(undamped)
  })

  it('dissipates relative velocity with a pure damper', () => {
    const world = createRigidWorld2D({ step })
    const a = world.add({ shape: 'circle', radius: 1, x: 0, y: 0, mass: 0 })
    const b = world.add({ shape: 'circle', radius: 1, x: 4, y: 0, vx: 12 })
    world.addJoint(a, b, { type: 'spring', length: 4, stiffness: 0, damping: 60 })
    world.advance(step)
    expect(b.vx).toBeCloseTo(6)
  })

  it('detaches only incident joints on body removal and all remaining joints on clear', () => {
    const world = createRigidWorld2D({ step })
    const a = world.add({ shape: 'circle', radius: 1, x: 0, y: 0 })
    const b = world.add({ shape: 'circle', radius: 1, x: 5, y: 0 })
    const c = world.add({ shape: 'circle', radius: 1, x: 10, y: 0 })
    const ab = world.addJoint(a, b, { type: 'hinge' })
    const bc = world.addJoint(b, c, { type: 'hinge' })
    const ac = world.addJoint(a, c, { type: 'rope', length: 6 })
    world.remove(b)
    expect(world.removeJoint(ab)).toBe(false)
    expect(world.removeJoint(bc)).toBe(false)
    world.advance(step)
    expect(c.x - a.x).toBeCloseTo(6)
    world.clear()
    expect(world.removeJoint(ac)).toBe(false)
  })
})
