import type { PhysicsBody2D } from './index'
import { describe, expect, it } from 'vitest'
import { createGridPhysicsWorld2D, createPhysicsWorld2D } from './index'

const circle = { shape: 'circle', radius: 1, x: 0, y: 0 } as const
const box = { shape: 'box', width: 2, height: 2, x: 0, y: 0 } as const

function overlaps(body: PhysicsBody2D, x: number, y: number, width: number, height: number) {
  const dx = Math.max(x - body.x, body.x - (x + width), 0)
  const dy = Math.max(y - body.y, body.y - (y + height), 0)
  return body.shape === 'circle'
    ? Math.hypot(dx, dy) <= body.width / 2
    : dx <= body.width / 2 && dy <= body.height / 2
}

describe('createGridPhysicsWorld2D', () => {
  it('rejects invalid sizes and visits touching neighbours once across negative and wrapped cells', () => {
    expect(() => createGridPhysicsWorld2D({ cellSize: 0 })).toThrow(RangeError)
    for (const x of [-2, 126, 0]) {
      const world = createGridPhysicsWorld2D({ cellSize: 2 })
      const a = world.add({ ...circle, x, vx: 6, restitution: 1 })
      const b = world.add({ ...box, x: x + 2 })
      world.add({ ...circle, x: x + 128 })
      world.advance(1 / 60)
      expect(world.stats.contacts).toBe(1)
      expect(a.vx).toBeCloseTo(0)
      expect(b.vx).toBeCloseTo(6)
    }
  })

  it('keeps walls and oversized dynamic bodies in the solver regardless of insertion order', () => {
    for (const reverse of [false, true]) {
      const world = createGridPhysicsWorld2D({ cellSize: 2 })
      const specs = [{ ...box, width: 400, y: 2, mass: 0 }, { ...circle, vy: 6, restitution: 1 }, { ...box, width: 8, x: 20, vy: 6, restitution: 1 }]
      const bodies = (reverse ? specs.reverse() : specs).map(world.add)
      world.advance(1 / 60)
      expect(world.stats.contacts).toBe(2)
      expect(bodies.filter(b => b.mass).map(b => b.vy)).toEqual([-6, -6])
    }
  })

  it('resolves both wall axes without damping a frictionless tangent or extending wall ends', () => {
    const world = createGridPhysicsWorld2D({ cellSize: 2 })
    world.add({ ...box, height: 40, x: 2, mass: 0, friction: 1 })
    world.add({ ...box, width: 40, y: 2, mass: 0, friction: 1 })
    const corner = world.add({ ...circle, vx: 6, vy: 12, restitution: 1 })
    const outside = world.add({ ...circle, y: 25, vx: 6, vy: 12, restitution: 1 })
    world.advance(1 / 60)
    expect(world.stats.contacts).toBe(2)
    expect(corner).toMatchObject({ vx: -6, vy: -12 })
    expect(outside).toMatchObject({ vx: 6, vy: 12 })
  })

  it('keeps query order independent of resolution, including removal and reuse', () => {
    function simulate(query: boolean) {
      const world = createGridPhysicsWorld2D({ cellSize: 2 })
      const bodies = [1, -1, 0].map(x => world.add({ ...box, x }))
      const area = { x: -10, y: -1, width: 20, height: 2 }
      if (query) {
        expect(world.query(area)).toHaveLength(3)
      }
      world.advance(1 / 60)
      world.remove(bodies[0]!)
      expect(world.query(area)).not.toContain(bodies[0])
      world.clear()
      const live = world.add(circle)
      expect(world.query(area)).toEqual([live])
      return bodies.map(body => body.x)
    }
    expect(simulate(true)).toEqual(simulate(false))
  })

  it('prunes dense columns without losing contacts against exhaustive detection', () => {
    const world = createGridPhysicsWorld2D({ cellSize: 6 })
    const bodies = Array.from({ length: 1000 }, (_, i) => world.add({
      ...(i % 2 ? { shape: 'box' as const, width: 6, height: 6 } : { shape: 'circle' as const, radius: 3 }),
      x: i % 40 * 6,
      y: Math.floor(i / 40) * 6,
    }))
    let contacts = 0
    for (let i = 0; i < bodies.length; i++) {
      for (let j = 0; j < i; j++) {
        if (world.intersects(bodies[i]!, bodies[j]!)) {
          contacts++
        }
      }
    }
    world.advance(1 / 60)
    expect(world.stats.contacts).toBe(contacts)
    expect(world.stats.candidatePairs).toBeLessThan(4000)
  })
})

describe('createPhysicsWorld2D', () => {
  it('transfers momentum by mass and applies restitution only once', () => {
    const world = createPhysicsWorld2D({ step: 0.125 })
    const light = world.add({ ...circle, vx: 8, restitution: 0.5 })
    const heavy = world.add({ ...circle, x: 2.75, mass: 3, restitution: 0.5 })
    world.advance(0.125)
    expect(light.vx).toBeCloseTo(-1)
    expect(heavy.vx).toBeCloseTo(3)
    expect(world.stats.contacts).toBe(1)

    world.advance(0.125)
    expect(light.vx).toBeCloseTo(-1)
    expect(heavy.vx).toBeCloseTo(3)
    expect(light.x + 2).toBeLessThan(heavy.x)
  })

  it('separates overlapping boxes without reversing an outgoing velocity', () => {
    const world = createPhysicsWorld2D()
    const wall = world.add({ ...box, mass: 0, restitution: 1 })
    const body = world.add({ ...box, x: -1.5, vx: -3, restitution: 1 })
    world.advance(1 / 60)
    expect(body.x).toBeCloseTo(-2, 2)
    expect(body.vx).toBe(-3)
    expect(wall.x).toBe(0)
  })

  it('slows tangential sliding on a fixed floor and suppresses small bounces', () => {
    const world = createPhysicsWorld2D({ gravityY: 8, step: 0.125, bounceThreshold: 2 })
    const floor = world.add({ ...box, width: 30, y: 2, mass: 0, friction: 0.5, restitution: 1 })
    const body = world.add({ ...box, vx: 4, friction: 0.5, restitution: 1 })
    world.advance(0.125)
    expect(body.vx).toBeGreaterThan(0)
    expect(body.vx).toBeLessThan(4)
    expect(body.vy).toBeCloseTo(0)
    expect(body.y).toBeCloseTo(0, 2)
    expect(floor).toMatchObject({ x: 0, y: 2, vx: 0, vy: 0 })
  })

  it('distinguishes a corner miss from tangency and reflects along the corner normal', () => {
    const world = createPhysicsWorld2D({ step: 0.125 })
    const corner = world.add({ ...box, mass: 0, restitution: 1 })
    const ball = world.add({ ...circle, radius: 5, x: 5, y: 5, vx: -3, vy: -4, restitution: 1 })
    expect(world.intersects(ball, corner)).toBe(false)
    world.move(ball, 4, 5)
    expect(world.intersects(corner, ball)).toBe(true)
    world.advance(0.125)
    expect(ball.vx).toBeCloseTo(3)
    expect(ball.vy).toBeCloseTo(4)
    expect(ball.x).toBeCloseTo(4, 2)
    expect(ball.y).toBeCloseTo(5, 2)
  })

  it('ejects a contained circle through the nearest face without adding energy', () => {
    const world = createPhysicsWorld2D()
    const ball = world.add({ ...circle, x: -3.5 })
    const block = world.add({ ...box, width: 10, height: 8, mass: 0 })
    expect(world.intersects(ball, block)).toBe(true)
    world.advance(1 / 60)
    expect(ball.x).toBeCloseTo(-6, 2)
    expect(ball).toMatchObject({ y: 0, vx: 0, vy: 0 })
  })

  it('reports completed substeps only, including catch-up and contact resolution', () => {
    const velocities: number[] = []
    let ball: PhysicsBody2D
    const world = createPhysicsWorld2D({
      step: 0.125,
      maxSteps: 2,
      onTiming(integrate, solve) {
        expect(integrate).toBeGreaterThanOrEqual(0)
        expect(solve).toBeGreaterThanOrEqual(0)
        velocities.push(ball.vx)
      },
    })
    ball = world.add({ ...circle, vx: 8, restitution: 1 })
    world.add({ ...box, x: 3, mass: 0 })
    world.advance(0.0625)
    expect(velocities).toEqual([])
    world.advance(1)
    expect(velocities).toEqual([-8, -8])
  })

  it('carries fractional time, caps catch-up and resets the clock on clear', () => {
    const world = createPhysicsWorld2D({ step: 0.25, maxSteps: 2, gravityX: -4 })
    const body = world.add({ ...circle, mass: 2 })
    world.setVelocity(body, 5, 1)
    world.impulse(body, -2, 6)
    expect(world.advance(0.125)).toBeCloseTo(0.5)
    expect(body).toMatchObject({ x: 0, y: 0, vx: 4, vy: 4 })
    expect(world.advance(0.125)).toBeCloseTo(0)
    expect(body).toMatchObject({ vx: 3, y: 1 })
    world.advance(2)
    expect(world.stats.steps).toBe(2)
    expect(body).toMatchObject({ vx: 1, y: 3 })
    expect(world.advance(0.125)).toBeCloseTo(0.5)
    expect(world.stats.steps).toBe(0)
    world.clear()
    const next = world.add({ ...circle, vy: 4 })
    expect(world.advance(0.125)).toBeCloseTo(0.5)
    expect(next.y).toBe(0)
  })

  it('updates point queries immediately after repeated moves and subsequent integration', () => {
    const world = createPhysicsWorld2D({ step: 0.25 })
    const ball = world.add({ ...circle, radius: 5, y: -32, vx: 4000 })
    const out = [ball]
    const point = (x: number, y: number) => world.query({ x, y, width: 0, height: 0 }, out)
    for (const x of [1024, -4096, 64, -64, 0]) {
      const previous = ball.x
      world.move(ball, x, -32)
      expect(point(previous, -32)).toBe(out)
      expect(out).toEqual([])
      expect(point(x + 4, -28)).toEqual([])
      expect(point(x + 3, -28)).toEqual([ball])
    }
    world.advance(0.25)
    expect(point(0, -32)).toEqual([])
    expect(point(1000, -32)).toEqual([ball])
  })

  it('matches exhaustive queries across negative coordinates, shared edges and oversized bodies', () => {
    const world = createPhysicsWorld2D()
    const bodies = [world.add({ ...box, width: 32768, height: 8, y: -4, mass: 0 })]
    for (let i = -8; i <= 8; i++) {
      const x = i * 64
      bodies.push(world.add({ ...circle, radius: 32, x, y: -32 }))
      bodies.push(world.add({ ...box, width: 64, height: 128, x, y: 64 }))
    }
    for (const rect of [
      { x: -16384, y: 0, width: 0, height: 0 },
      { x: -96, y: -64, width: 0, height: 192 },
      { x: -128, y: 0, width: 256, height: 0 },
      { x: -222, y: -63, width: 85, height: 6 },
      { x: -20000, y: -128, width: 40000, height: 256 },
    ]) {
      const expected = bodies.filter(body => overlaps(body, rect.x, rect.y, rect.width, rect.height))
      const hits = world.query(rect)
      expect(hits).toHaveLength(expected.length)
      for (const body of expected) {
        expect(hits).toContain(body)
      }
    }
  })

  it('prunes sparse pairs while counting contacts across substeps, not solver iterations', () => {
    const world = createPhysicsWorld2D({ step: 0.125 })
    for (let i = 1; i <= 100; i++) {
      world.add({ ...circle, x: i * 1024 })
    }
    for (const [y, x] of [[0, 2.5], [1024, 3.5]] as const) {
      world.add({ ...circle, y, vx: 8, restitution: 1 })
      world.add({ ...circle, y, x, restitution: 1 })
    }
    world.advance(0.25)
    expect(world.stats.contacts).toBe(2)
    expect(world.stats.candidatePairs).toBeGreaterThanOrEqual(2)
    expect(world.stats.candidatePairs).toBeLessThan(world.size * (world.size - 1) / 2)
    world.advance(0.0625)
    expect(world.stats).toMatchObject({ steps: 0, candidatePairs: 0, contacts: 0 })
  })

  it('prunes vertical stacks and finds bodies after changing the sweep axis', () => {
    const world = createPhysicsWorld2D()
    const bodies = Array.from({ length: 128 }, (_, i) => world.add({ ...box, y: i * 10 }))
    world.advance(1 / 60)
    expect(world.stats.candidatePairs).toBe(0)
    const area = { x: -1, y: 500, width: 2, height: 10 }
    expect(world.query(area)).toEqual([bodies[50], bodies[51]])
    bodies.forEach((body, i) => world.move(body, (127 - i) * 10, 0))
    expect(world.query(area)).toEqual([])
    expect(world.query({ ...area, x: 500, y: 0 })).toEqual([bodies[77]])
  })

  it('rejects invalid dimensions and motion without poisoning the live index', () => {
    expect(() => createPhysicsWorld2D({ iterations: 0 })).toThrow(RangeError)
    const world = createPhysicsWorld2D()
    const body = world.add(circle)
    expect(() => world.add({ ...box, width: 0 })).toThrow(RangeError)
    expect(() => world.add({ ...circle, mass: -1 })).toThrow(RangeError)
    expect(() => world.move(body, 1, Number.NaN)).toThrow(RangeError)
    expect(() => world.impulse(body, Infinity, 0)).toThrow(RangeError)
    world.advance(1 / 60)
    expect(world.query({ x: 0, y: 0, width: 0, height: 0 })).toEqual([body])
  })

  it('rejects foreign, removed and cleared handles even after adding replacements', () => {
    const world = createPhysicsWorld2D()
    const foreign = createPhysicsWorld2D().add(circle)
    const removed = world.add(circle)
    const cleared = world.add(box)
    expect(world.remove(removed)).toBe(true)
    expect(world.size).toBe(1)
    expect(world.query({ x: 0, y: 0, width: 1, height: 1 })).toEqual([cleared])
    world.clear()
    const live = world.add(circle)
    for (const invalid of [foreign, removed, cleared]) {
      expect(world.remove(invalid)).toBe(false)
      expect(() => world.move(invalid, 1, 2)).toThrow()
      expect(() => world.setVelocity(invalid, 3, 4)).toThrow()
      expect(() => world.impulse(invalid, 1, 1)).toThrow()
      expect(() => world.intersects(live, invalid)).toThrow()
      expect(() => world.intersects(invalid, live)).toThrow()
    }
    expect(world.size).toBe(1)
    expect(world.query({ x: 0, y: 0, width: 1, height: 1 })).toEqual([live])
  })
})
