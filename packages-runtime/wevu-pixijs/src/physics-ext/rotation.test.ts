import { expect, it } from 'vitest'
import { createPolygonBody2D } from '../physicsExt'
import { planarLength } from '../studio/surfaces/planar'

it('preserves rotated positions across negative and positive quadrant boundaries and long spins', () => {
  const body = createPolygonBody2D([
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ])
  const first = body.vertices[0]!
  for (const a of [
    -1048576,
    -7.25,
    -Math.PI,
    -Math.PI / 2,
    -Math.PI / 4,
    0,
    Math.PI / 4,
    Math.PI / 2,
    Math.PI,
    Math.PI * 1.5,
    2 * Math.PI,
    1048576,
    1e14,
  ]) {
    body.move(0, 0, a - body.angle)
    expect(first[0]).toBeCloseTo(Math.cos(body.angle), 14)
    expect(first[1]).toBeCloseTo(Math.sin(body.angle), 14)
    expect(Math.hypot(...first)).toBeCloseTo(1, 14)
  }
})
it('normalizes near-zero and very long edges without overflow or underflow', () => {
  for (const scale of [1e-260, 1, 1e260]) {
    expect(planarLength(-4 * scale, 3 * scale) / scale).toBeCloseTo(5, 14)
  }
  expect(planarLength(0, 0)).toBe(0)
})
