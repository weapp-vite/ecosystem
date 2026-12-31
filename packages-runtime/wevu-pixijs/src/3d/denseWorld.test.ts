import { expect, it } from 'vitest'
import { createDenseWorld3D } from './denseWorld'
import { createRotatingWorld3D } from './rotatingWorld'

it.each([true, false])('updates both scan participants when position correction crosses a cell (fixed first: %s)', (fixedFirst) => {
  const w = createDenseWorld3D({ cellSize: 1, iterations: 1 })
  const fixed = { position: [0, 0.55, 0], radius: 0.45, mass: 0 } as const
  const moving = { position: [0, 0.95, 0], radius: 0.45 } as const
  w.add(fixedFirst ? fixed : moving)
  w.add(fixedFirst ? moving : fixed)
  const pushed = w.add({ position: [0, 2.02, 0], radius: 0.45 })
  w.add({ position: [10, 0, 0], radius: 0.45 })
  w.advance(1 / 60)
  expect(w.stats.contacts).toBe(2)
  expect(pushed.position[1]).toBeGreaterThan(2.02)
})

it('matches ordered OBB, ball and large wall contacts across bit words, negative cells, removal and reuse', () => {
  const dense = createDenseWorld3D({ cellSize: 1.5 })
  const scan = createRotatingWorld3D()
  function fill(w: typeof scan, count: number) {
    const bodies = [w.add({ position: [-96, -1, 0], halfSize: [12, 0.4, 12], mass: 0 })]
    for (let i = 0; i < count; i++) {
      const shape = i % 2 ? { radius: 0.42 } : { halfSize: [0.43, 0.34, 0.45] as const }
      bodies.push(w.add({
        ...shape,
        position: [-99 + (i % 8) * 0.85, -0.22 + Math.floor(i / 32) * 0.84, Math.floor(i / 8) % 4 * 0.88],
        rotation: [i / 7, i / 13, i / 23],
        velocity: [Math.sin(i), -0.5, Math.cos(i)],
        angularVelocity: [0.8, 0.3, 1.2],
      }))
    }
    w.remove(bodies.splice(2, 1)[0]!)
    return bodies
  }
  for (const n of [32, 65, 131, 7]) {
    const a = fill(dense, n)
    const b = fill(scan, n)
    for (let i = 0; i < 6; i++) {
      dense.advance(1 / 60)
      scan.advance(1 / 60)
      expect(dense.stats.contacts).toBe(scan.stats.contacts)
      expect(dense.stats.candidatePairs).toBeLessThanOrEqual(scan.stats.candidatePairs)
    }
    const state = (v: typeof a[number]) => [v.position, v.rotation, v.velocity, v.angularVelocity]
    expect(a.map(state)).toEqual(b.map(state))
    dense.clear()
    scan.clear()
  }
})

it('keeps decimal tangency in the sweep without inflating query bounds or bridging a gap', () => {
  for (const world of [createRotatingWorld3D(), createDenseWorld3D({ cellSize: 1.35 })]) {
    const moving = world.add({ position: [0, 0, 0], velocity: [6, 0, 0], radius: 0.5, restitution: 1 })
    world.add({ position: [1.1, 0, 0], radius: 0.5, mass: 0, restitution: 1 })
    world.advance(1 / 60)
    expect(moving.velocity[0]).toBe(-6)
    expect(world.stats.contacts).toBe(1)
    // 0.1 + 0.5 和 1.1 - 0.5 相差一个浮点间距，查询仍取闭合的原始边界。
    expect(world.query([0.6, 0, 0], [0.6, 0, 0])).toEqual([moving])
    world.advance(1 / 60)
    expect(world.stats.contacts).toBe(0)
  }
})

it('rejects invalid cell sizes and preserves large-coordinate contacts', () => {
  for (const cellSize of [0, -1, Infinity, Number.NaN]) {
    expect(() => createDenseWorld3D({ cellSize })).toThrow(RangeError)
  }
  const w = createDenseWorld3D({ cellSize: 1 })
  w.add({ position: [0, 2 ** 42, 0], radius: 0.4, mass: 0 })
  const b = w.add({ position: [0, 2 ** 42 + 0.5, 0], radius: 0.4 })
  w.add({ position: [100, 2 ** 42, 0], radius: 0.4 })
  w.advance(1 / 60)
  expect(b.position[1] - 2 ** 42).toBeCloseTo(0.8, 2)
})
