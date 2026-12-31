import { describe, expect, it } from 'vitest'
import { createAdaptiveRigidWorld2D, createGridRigidWorld2D, createProfiledRigidWorld2D } from './rigidWorld'

const circle = { shape: 'circle', radius: 2, x: 0, y: 0 } as const
const step = 1 / 60

describe('rigid diagnostics and adaptive indexing', () => {
  it('keeps the live trajectory and measures once per phase, not per pair', () => {
    let reads = 0
    const profile = createProfiledRigidWorld2D({ cellSize: 6, now: () => ++reads })
    const control = createGridRigidWorld2D({ cellSize: 6 })
    const simulations = [profile, control].map((w) => {
      w.add({ shape: 'box', x: 10, y: 3, width: 100, height: 2, mass: 0 })
      const bodies = Array.from({ length: 24 }, (_, i) => w.add({ ...circle, x: i * 3.9, y: -1, vx: i % 2 ? -5 : 5, vy: 60, restitution: 0.5 }))
      return () => bodies.map(({ x, y, vx, vy, angle, angularVelocity }) => [x, y, vx, vy, angle, angularVelocity])
    })
    profile.advance(step)
    control.advance(step)
    expect(reads).toBe(0)
    for (let i = 0; i < 10; i++) {
      profile.profileStep()
      control.advance(step)
      expect(profile.stats).toEqual(control.stats)
      expect(simulations[0]!()).toStrictEqual(simulations[1]!())
    }
    expect(profile.passes[0]!.runs).toBe(10)
    expect(profile.passes[0]!.large).toBe(10)
    expect(profile.passes[0]!.impulses).toBeGreaterThan(0)
    expect(profile.passes[0]!.corrections).toBeGreaterThan(0)
    const runs = profile.passes.reduce((sum, p) => sum + p.runs, 0)
    expect(reads).toBeLessThanOrEqual(8 * runs)
  })

  it('switches indices without losing bodies or rays and preserves the clock remainder', () => {
    const w = createAdaptiveRigidWorld2D({ cellSize: 6, gridThreshold: 2 })
    const target = w.add({ ...circle, vx: 60 })
    expect(w.strategy()).toBe('scan')
    w.advance(step / 2)
    const extra = w.add({ ...circle, x: 50 })
    expect(w.strategy()).toBe('grid')
    w.advance(step / 2)
    expect(w.raycast(-10, 0, 10, 0)?.x).toBeCloseTo(-1)
    w.remove(extra)
    expect(w.strategy()).toBe('scan')
    w.advance(step)
    expect(target.x).toBeCloseTo(2)
    expect(w.raycast(-10, 0, 10, 0)?.x).toBeCloseTo(0)
    w.clear()
    expect(w.raycast(-10, 0, 10, 0)).toBeUndefined()
  })

  it('reuses only stable sleeping contacts and invalidates them on sensor edits', () => {
    const events: string[] = []
    const w = createGridRigidWorld2D({ cellSize: 6, sleep: { delay: step }, onContact: phase => events.push(phase) })
    const body = w.add(circle)
    const trigger = w.add({ ...circle, sensor: true, mass: 0 })
    for (let i = 0; i < 4; i++) {
      w.advance(step)
    }
    expect(body.sleeping).toBe(true)
    expect(w.stats.candidatePairs).toBe(0)
    w.move(trigger, 10, 0)
    w.advance(step)
    w.move(trigger, 0, 0)
    w.advance(step)
    w.setFilter(trigger, { mask: 0 })
    w.advance(step)
    expect(events).toEqual(['begin', 'stay', 'stay', 'stay', 'end', 'begin', 'end'])
    w.impulse(body, 60, 0)
    w.advance(step)
    expect(body.x).toBeCloseTo(1)
  })
})
