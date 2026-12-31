import { describe, expect, it } from 'vitest'
import { createRigidWorld2D } from './rigidWorld'

const step = 1 / 60
const circle = { shape: 'circle', radius: 1, x: 0, y: 0, restitution: 1, friction: 0 } as const
const wall = { shape: 'box', width: 0.2, height: 20, mass: 0, x: 10, y: 0, restitution: 1, friction: 0 } as const

describe('rigid bullet sweeps', () => {
  it('reflects at a thin rotated wall and travels for the remainder of the step', () => {
    const world = createRigidWorld2D({ step })
    world.add({ ...wall, angle: Math.PI / 4 })
    const bullet = world.add({ ...circle, vx: 1200, bullet: true })
    world.advance(step)
    const impactX = 10 - 1.1 * Math.SQRT2
    expect(bullet.x).toBeCloseTo(impactX)
    expect(bullet.y).toBeCloseTo(impactX - 20)
    expect(bullet.vy).toBeCloseTo(-1200)
  })

  it('reports a sensor crossed between endpoints without blocking the bullet', () => {
    const events: string[] = []
    const world = createRigidWorld2D({ step, onContact: type => events.push(type) })
    const bullet = world.add({ ...circle, vx: 1200, bullet: true })
    world.add({ ...wall, sensor: true })
    world.advance(step)
    expect(events).toContain('begin')
    expect(bullet.x).toBeCloseTo(20)
    expect(bullet.vx).toBeCloseTo(1200)
  })

  it('uses relative motion when neither circle reaches the other’s starting position', () => {
    const world = createRigidWorld2D({ step })
    const a = world.add({ ...circle, vx: 600, bullet: true })
    const b = world.add({ ...circle, x: 16, vx: -600 })
    world.advance(step)
    expect(a.x).toBeCloseTo(4)
    expect(b.x).toBeCloseTo(12)
    expect(a.vx).toBeCloseTo(-600)
    expect(b.vx).toBeCloseTo(600)
  })

  it('reflects around the actual corner rather than the padded box face', () => {
    const world = createRigidWorld2D({ step })
    const bullet = world.add({ ...circle, y: 10.6, vx: 1200, bullet: true })
    world.add(wall)
    world.advance(step)
    // 接触法线为 (0.8, -0.6)，圆心到达 x = 9.1 后反射。
    expect(bullet.vx).toBeCloseTo(-336)
    expect(bullet.vy).toBeCloseTo(1152)
    expect(bullet.x).toBeCloseTo(9.1 - 10.9 * 0.28)
  })

  it('ignores a diagonal near miss inside the square padding of a corner', () => {
    const events: string[] = []
    const world = createRigidWorld2D({ step, onContact: type => events.push(type) })
    world.add(wall)
    const bullet = world.add({ ...circle, y: 1.7, vx: 1200, vy: 1200, bullet: true })
    world.advance(step)
    expect(events).toEqual([])
    expect(bullet.x).toBeCloseTo(20)
  })

  it('sweeps two oriented boxes and preserves a centered face impact without spin', () => {
    const world = createRigidWorld2D({ step })
    const angle = Math.PI / 6
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    world.add({ ...wall, angle, x: 10 * c, y: 10 * s })
    const bullet = world.add({ ...wall, width: 2, height: 3, mass: 1, angle, x: 0, vx: 1200 * c, vy: 1200 * s, bullet: true })
    world.advance(step)
    expect(bullet.x).toBeCloseTo(-2.2 * c)
    expect(bullet.y).toBeCloseTo(-2.2 * s)
    expect(bullet.angularVelocity).toBeCloseTo(0)
  })

  it('resolves simultaneous shots at one wall before advancing the remaining time', () => {
    const world = createRigidWorld2D({ step })
    world.add({ ...wall, height: 500 })
    const shots = Array.from({ length: 40 }, (_, i) => world.add({ ...circle, y: i * 4, vx: 1200, bullet: true }))
    const free = world.add({ ...circle, y: 300, vx: 60 })
    world.advance(step)
    for (const shot of shots) {
      expect(shot.vx).toBe(-1200)
      expect(shot.x).toBeCloseTo(-2.2)
    }
    expect(free.x).toBeCloseTo(1)
  })

  it('resolves initial penetration near the end of a rotated wall before a fast crossing', () => {
    const world = createRigidWorld2D({ step })
    world.add({ ...wall, x: 0, angle: Math.PI / 2 })
    const bullet = world.add({ ...circle, x: 6, y: -1, vy: 1200, bullet: true })
    world.advance(step)
    expect(bullet.vy).toBeCloseTo(-1200)
    expect(bullet.y).toBeLessThan(-20)
  })

  it('detects a fast moving sensor crossing a stationary bullet on the negative y axis', () => {
    const events: string[] = []
    const world = createRigidWorld2D({ step, onContact: type => events.push(type) })
    world.add({ ...circle, bullet: true })
    world.add({ ...circle, y: 10, vy: -1200, sensor: true })
    world.advance(step)
    expect(events).toEqual(['begin'])
  })

  it('rechecks sensors on the rebound without reporting one beyond the wall', () => {
    const hits: number[] = []
    const world = createRigidWorld2D({ step, onContact: (_, __, b) => hits.push(b.x) })
    const bullet = world.add({ ...circle, vx: 1200, bullet: true })
    world.add({ ...wall, x: -5, sensor: true })
    world.add({ ...wall, x: 6, width: 2 })
    world.add({ ...wall, sensor: true })
    world.advance(step)
    expect(hits).toEqual([6, -5])
    expect(bullet.x).toBeCloseTo(-12)
  })

  it('resolves an initially touching bullet once and lets it depart', () => {
    const world = createRigidWorld2D({ step })
    world.add({ ...circle, mass: 0, x: 2 })
    const bullet = world.add({ ...circle, vx: 1200, bullet: true })
    world.advance(step)
    expect(bullet.x).toBeCloseTo(-20)
    expect(bullet.vx).toBeCloseTo(-1200)
  })
})
