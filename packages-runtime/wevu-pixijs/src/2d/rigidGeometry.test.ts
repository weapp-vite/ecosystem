import { describe, expect, it } from 'vitest'
import { createRigidWorld2D } from './rigidWorld'

const box = { shape: 'box', x: 0, y: 0, width: 2, height: 2 } as const
const circle = { shape: 'circle', x: 0, y: 0, radius: 1 } as const
const step = 1 / 60

describe('rigid geometry', () => {
  it('rejects bounding-box overlap on the second box’s separating axis', () => {
    const world = createRigidWorld2D()
    const a = world.add(box)
    const b = world.add({ ...box, angle: Math.PI / 4, x: 2, y: 2 })
    expect(world.intersects(a, b)).toBe(false)
    world.move(b, 1.6, 1.6)
    expect(world.intersects(a, b)).toBe(true)
    world.setAngle(b, 0)
    world.move(b, 2, 2)
    expect(world.intersects(a, b)).toBe(true)
  })

  it('distinguishes a rounded corner from a square expansion and ejects an enclosed circle', () => {
    const world = createRigidWorld2D({ step })
    const ball = world.add({ ...circle, x: 1.8, y: 1.8 })
    const wall = world.add({ ...box, mass: 0 })
    expect(world.intersects(ball, wall)).toBe(false)
    world.move(ball, 1.6, 1.6)
    expect(world.intersects(wall, ball)).toBe(true)
    world.setAngle(wall, Math.PI / 4)
    world.move(ball, 0.5, 0.5)
    world.advance(step)
    expect(ball.x).toBeCloseTo(Math.SQRT2)
    expect(ball.y).toBeCloseTo(Math.SQRT2)
  })

  it('resolves concentric circles by inverse mass without adding energy', () => {
    const world = createRigidWorld2D({ step })
    const a = world.add(circle)
    const b = world.add({ ...circle, mass: 3 })
    world.advance(step)
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(2)
    expect(Math.hypot(b.x, b.y)).toBeCloseTo(0.5)
    expect(Math.hypot(a.vx, a.vy, b.vx, b.vy)).toBe(0)
  })

  it('bounces a flat face without torque even away from the platform center', () => {
    const world = createRigidWorld2D({ step, bounceThreshold: 0 })
    world.add({ ...box, width: 20, mass: 0 })
    const falling = world.add({ ...box, x: 5, y: -2, vy: 6, restitution: 0.5 })
    world.advance(step)
    expect(falling.vy).toBeCloseTo(-3)
    expect(falling.angularVelocity).toBeCloseTo(0)
  })

  it('converts an off-center impact into spin and respects fixed rotation', () => {
    for (const fixedRotation of [false, true]) {
      const world = createRigidWorld2D({ step })
      const target = world.add({ ...box, fixedRotation, friction: 0 })
      world.add({ ...circle, x: -2, y: 0.75, vx: 6 })
      world.advance(step)
      expect(target.vx).toBeGreaterThan(0)
      if (fixedRotation) {
        expect(target.angularVelocity).toBe(0)
      }
      else {
        expect(target.angularVelocity).toBeCloseTo(-0.75 * target.vx * 1.5)
      }
    }
  })
  it('limits sliding friction by normal impulse and suppresses slow bounce', () => {
    const world = createRigidWorld2D({ step, bounceThreshold: 2 })
    world.add({ ...box, width: 20, mass: 0, friction: 0.25 })
    const ball = world.add({ ...circle, y: -2, vx: 5, vy: 1, restitution: 1, friction: 1 })
    world.advance(step)
    expect(ball.vy).toBeCloseTo(0)
    expect(ball.vx).toBeCloseTo(4.5)
    expect(ball.angularVelocity).toBeGreaterThan(0)
  })

  it('returns the nearest rotated face in world coordinates, including an interior start', () => {
    const world = createRigidWorld2D()
    world.add({ ...circle, x: 5 })
    const diamond = world.add({ ...box, angle: Math.PI / 4 })
    const hit = world.raycast(-4, 0.5, 6, 0.5)
    expect(hit?.body).toBe(diamond)
    expect(hit?.x).toBeCloseTo(0.5 - Math.SQRT2)
    expect(hit?.y).toBeCloseTo(0.5)
    expect(hit?.fraction).toBeCloseTo((4.5 - Math.SQRT2) / 10)
    expect(hit?.nx).toBeCloseTo(-Math.SQRT1_2)
    expect(hit?.ny).toBeCloseTo(Math.SQRT1_2)
    expect(world.raycast(0, 0, 4, 0)?.fraction).toBe(0)
    expect(world.raycast(-4, 0, -2, 0)).toBeUndefined()
    world.setAngle(diamond, 0)
    const shallow = world.raycast(-1.1, 0.99, 1, 0.99)
    expect(shallow?.nx).toBe(-1)
    expect(shallow?.ny).toBeCloseTo(0)
  })

  it('clips a ray to the segment and preserves tangent and endpoint circle hits', () => {
    const world = createRigidWorld2D()
    world.add(circle)
    expect(world.raycast(-3, 0, -1.1, 0)).toBeUndefined()
    expect(world.raycast(-3, 0, -1, 0)?.fraction).toBe(1)
    expect(world.raycast(0, 0.5, 0, 3)?.fraction).toBe(0)
    const tangent = world.raycast(-3, 1, 3, 1)
    expect(tangent?.fraction).toBeCloseTo(0.5)
    expect(tangent?.ny).toBeCloseTo(1)
  })
})
