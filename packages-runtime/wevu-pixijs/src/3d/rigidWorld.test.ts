import { expect, it } from 'vitest'
import { createRigidWorld3D } from './rigidWorld'

const step = 1 / 60
const halfSize = [0.5, 0.5, 0.5] as const

it('rejects spherical corner false positives and ejects a ball inside a fixed box through the closest face', () => {
  const w = createRigidWorld3D()
  const box = w.add({ position: [0, 0, 0], halfSize, mass: 0 })
  const ball = w.add({ position: [0.9, 0.9, 0], radius: 0.5 })
  expect(w.intersects(box, ball)).toBe(false)
  w.move(ball, [0, 0, -0.4])
  expect(w.intersects(ball, box)).toBe(true)
  w.advance(step)
  expect(ball.position).toEqual([0, 0, -1])
  expect(box.position).toEqual([0, 0, 0])
  w.move(ball, [0.7, 0.7, 0])
  w.advance(step)
  expect(ball.position[0]).toBeCloseTo(0.5 + Math.SQRT1_2 / 2)
  expect(ball.position[1]).toBeCloseTo(ball.position[0])
})

it('transfers elastic momentum through touching boxes and applies tangential friction at the floor', () => {
  const w = createRigidWorld3D()
  const chain = [0, 1, 2].map(z => w.add({ position: [0, 0, z], halfSize, restitution: 1 }))
  w.setVelocity(chain[0]!, [0, 0, 3])
  w.advance(step)
  expect(chain.map(b => b.velocity[2])).toEqual([0, 0, 3])
  w.clear()
  w.add({ position: [0, -1, 0], halfSize: [8, 0.5, 8], mass: 0, friction: 0.5 })
  const b = w.add({ position: [0, 0, 0], halfSize, velocity: [3, -2, 0], friction: 0.5 })
  w.advance(step)
  expect(b.velocity).toEqual([2, 0, 0])
  expect(b.position[1]).toBeCloseTo(0)
})

it('prunes sparse Z lanes, finds large spanning bodies and invalidates the index on moves and removal', () => {
  const w = createRigidWorld3D()
  const lane = Array.from({ length: 128 }, (_, i) => w.add({ position: [0, 0, i * 3], radius: 0.5 }))
  w.advance(step)
  expect(w.stats.candidatePairs).toBe(0)
  const span = w.add({ position: [0, 2, 180], halfSize: [1, 1, 220], mass: 0 })
  const out = w.query([-1, 0, 299.5], [1, 1, 300])
  expect(new Set(out)).toEqual(new Set([span, lane[100]]))
  w.move(lane[100]!, [0, 0, -50])
  expect(w.query([-1, 0, 299.5], [1, 1, 300], out)).toEqual([span])
  expect(w.remove(span)).toBe(true)
  expect(w.query([-1, 0, 299.5], [1, 1, 300], out)).toEqual([])
  w.clear()
  expect(() => w.move(lane[0]!, [1, 0, 0])).toThrow()
})

it('rechecks newly overlapping pairs and preserves mass-weighted position for mixed masses', () => {
  const w = createRigidWorld3D({ iterations: 10 })
  const a = w.add({ position: [0, 0, 0], radius: 1, mass: 2 })
  const b = w.add({ position: [1.4, 0, 0], radius: 1 })
  const c = w.add({ position: [3.5, 0, 0], halfSize: [1, 1, 1] })
  w.advance(step)
  expect(c.position[0]).toBeGreaterThan(3.5)
  expect(2 * a.position[0] + b.position[0] + c.position[0]).toBeCloseTo(4.9)
  expect(b.position[0] - a.position[0]).toBeCloseTo(2, 3)
  expect(c.position[0] - b.position[0]).toBeCloseTo(2, 3)
})
