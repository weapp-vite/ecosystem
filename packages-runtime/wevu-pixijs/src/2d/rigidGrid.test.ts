import type { RigidBody2D, RigidWorld2D } from './rigidWorld'
import { describe, expect, it } from 'vitest'
import { createGridRigidWorld2D, createRigidWorld2D } from './rigidWorld'

const step = 1 / 60
const circle = { shape: 'circle', x: 0, y: 0, radius: 1 } as const
const box = { shape: 'box', x: 0, y: 0, width: 9, height: 9 } as const

function rayTrace(world: RigidWorld2D) {
  const bodies: RigidBody2D[] = []
  function cast(...args: Parameters<RigidWorld2D['raycast']>) {
    const hit = world.raycast(...args)
    return hit && { ...hit, body: bodies.indexOf(hit.body) }
  }

  // 两个物体的左边界相同，先加入的小体应优先于大体。
  bodies.push(world.add({ ...circle, sensor: true }), world.add({ ...box, x: 9, width: 20, category: 2 }))
  const hits = [
    cast(-90, 0, 90, 0),
    cast(-90, 0, 90, 0, { includeSensors: false }),
    cast(-90, 0, 90, 0, { mask: 2 }),
    cast(0, -1e6, 0, 1e6),
  ]
  world.clear()
  hits.push(cast(-90, 0, 90, 0))
  bodies.length = 0

  let seed = 42
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
  const coord = () => random() * 120 - 60
  for (let i = 0; i < 64; i++) {
    const shape = i % 2 ? { ...circle, radius: 1 + random() * 5 } : { ...box, width: 3 + random() * 12, height: 2, angle: random() * Math.PI }
    bodies.push(world.add({ ...shape, x: coord(), y: coord(), category: 1 << (i % 3), sensor: i % 5 === 0 }))
  }
  for (let i = 0; i < 120; i++) {
    const x = coord()
    const y = coord()
    hits.push(cast(x, y, i % 4 === 0 ? x : coord(), i % 4 === 1 ? y : coord(), { mask: i % 7 + 1, includeSensors: i % 2 === 0 }))
  }
  const target = world.add({ ...box, x: -90, y: 90 })
  bodies.push(target)
  hits.push(cast(-100, 90, -80, 90))
  world.move(target, 90, 90)
  hits.push(cast(-100, 90, -80, 90), cast(80, 95, 100, 95))
  world.setAngle(target, Math.PI / 4)
  hits.push(cast(80, 95, 100, 95))
  world.remove(target)
  hits.push(cast(80, 95, 100, 95))
  return hits
}

describe('grid rigid world', () => {
  it('matches scan contacts as rotation expands a box across cells and a large body crosses a wall', () => {
    function trace(grid: boolean) {
      const frames = []
      const events: string[] = []
      const bodies: RigidBody2D[] = []
      const onContact = (phase: string, a: RigidBody2D, b: RigidBody2D) => events.push(`${phase}:${bodies.indexOf(a)}:${bodies.indexOf(b)}`)
      const world = grid ? createGridRigidWorld2D({ cellSize: 9, onContact }) : createRigidWorld2D({ onContact })
      const rotor = world.add({ ...box, x: -0.1, y: -9.1, sensor: true })
      bodies.push(rotor, world.add({ ...circle, x: 9.1, y: -9.1, radius: 4.5 }))
      bodies.push(world.add({ ...box, y: 36, width: 2e6, height: 2, mass: 0, sensor: true }))
      bodies.push(world.add({ ...box, x: -9000, y: 18, width: 30, height: 12, vy: 540 }))
      bodies.push(world.add({ ...circle, x: -28, y: -18, vx: 540, sensor: true }), world.add({ ...circle, x: -8, y: -18 }))
      for (const angle of [0, Math.PI / 4, Math.PI / 4, 0]) {
        world.setAngle(rotor, angle)
        world.advance(step)
        frames.push({ contacts: world.stats.contacts, events: events.splice(0).sort() })
      }
      return frames
    }
    expect(trace(true)).toEqual(trace(false))
  })

  it('counts a tangent pair once across a negative cell boundary only with mutual masks', () => {
    const world = createGridRigidWorld2D({ cellSize: 9 })
    const a = world.add({ ...circle, x: -9, radius: 4.5, sensor: true, category: 1, mask: 2 })
    const b = world.add({ ...circle, radius: 4.5, category: 2, mask: 2 })
    world.advance(step)
    expect(world.stats.contacts).toBe(0)
    world.setFilter(b, { mask: 1 })
    world.advance(step)
    expect(world.stats).toMatchObject({ contacts: 1, candidatePairs: 1 })
    world.setFilter(a, { mask: 1 })
    world.advance(step)
    expect(world.stats.contacts).toBe(0)
  })

  it('matches nearest scan hits, normals and tie breaks across edits and filtered segments', () => {
    expect(rayTrace(createGridRigidWorld2D({ cellSize: 9 }))).toEqual(rayTrace(createRigidWorld2D()))
  })

  it('does not reuse a contact stamp for the first ray after an unchanged solver pass', () => {
    const w = createGridRigidWorld2D({ cellSize: 9 })
    const near = w.add({ ...circle, x: 2, y: 3 })
    w.add({ ...circle, x: 6, y: 3 })
    w.advance(step)
    expect(w.raycast(0, 3, 8, 3)?.body).toBe(near)
    expect(w.raycast(0, 3, 8, 3)?.body).toBe(near)
    w.move(near, 10, 10)
    expect(w.raycast(12, 6, 6, 12)?.body).toBeUndefined()
    expect(w.raycast(10, 10, 10, 10)?.body).toBe(near)
  })

  it('keeps resting contact events until separation and drops idle solver work without listeners', () => {
    for (const listen of [true, false]) {
      const phases: string[] = []
      const w = createGridRigidWorld2D({
        cellSize: 9,
        sleep: { delay: step },
        ...(listen ? { onContact: (type: string) => phases.push(type) } : {}),
      })
      const body = w.add(circle)
      const wall = w.add({ ...box, x: 5.5, mass: 0 })
      w.advance(step)
      w.advance(step)
      expect(body.sleeping).toBe(true)
      if (!listen) {
        expect(w.stats.candidatePairs).toBe(0)
      }
      w.move(wall, 20, 0)
      w.advance(step)
      expect(phases).toEqual(listen ? ['begin', 'stay', 'end'] : [])
    }
  })

  it('includes a corner reached exactly at a grid crossing and updates rectangular query projections', () => {
    const world = createGridRigidWorld2D({ cellSize: 9 })
    const target = world.add({ ...box, x: 10, y: 10, width: 2, height: 2 })
    expect(world.raycast(12, 6, 6, 12)?.body).toBe(target)
    expect(world.raycast(6, 12, 12, 6)?.body).toBe(target)
    expect(world.query({ x: -40, y: 9, width: 50, height: 2 })).toEqual([target])
    expect(world.query({ x: 0, y: 0, width: 0, height: 0 })).toEqual([])
  })

  it('prunes a sparse column without losing its one contact', () => {
    const world = createGridRigidWorld2D({ cellSize: 9 })
    for (let i = -64; i < 64; i++) {
      world.add({ ...circle, y: i * 36 })
    }
    world.add({ ...circle, y: 1, sensor: true })
    world.advance(step)
    expect(world.stats.contacts).toBe(1)
    expect(world.stats.candidatePairs).toBeLessThan(world.size)
  })
})
