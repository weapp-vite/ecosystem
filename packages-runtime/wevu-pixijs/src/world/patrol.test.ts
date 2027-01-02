import type { TargetCandidate } from './behavior'
import type { PatrolSpec } from './patrol'
import { describe, expect, it } from 'vitest'
import { createNavMesh } from './navMesh'
import { createPatrolSystem } from './patrol'

const guard: PatrolSpec = {
  id: 'lily',
  team: 'wardens',
  waypoints: [{ x: 1, y: 1 }, { x: 5, y: 1 }],
  speed: 1,
  chaseSpeed: 2,
  sight: 3,
  retainRange: 4,
  searchSeconds: 0.3,
}
const target = (x: number, y: number): TargetCandidate => ({ id: 't', team: 'visitors', position: { x, y } })

describe('patrol controller', () => {
  it('resumes its interrupted patrol via the departure point without tracking a hidden target', () => {
    const mesh = createNavMesh(8, 6)
    const system = createPatrolSystem(mesh, [guard])
    const unit = system.units[0]!
    system.update(1, [])
    expect(unit.position.x).toBeCloseTo(2)
    const visitor = target(2, 3)
    system.update(0.25, [visitor])
    expect(unit.mode).toBe('chase')
    expect(unit.targetId).toBe('t')
    expect(unit.position.y).toBeCloseTo(1.5)
    const hidden = { ...visitor, active: false, position: { x: 7, y: 0 } }
    system.update(0.1, [hidden])
    expect(unit.mode).toBe('search')
    expect(unit.targetId).toBeUndefined()
    expect(unit.destination).toEqual({ x: 2, y: 3 })
    system.update(1, [hidden])
    system.update(1, [hidden])
    expect(unit.mode).toBe('return')
    expect(unit.destination.x).toBeCloseTo(2)
    expect(unit.destination.y).toBeCloseTo(1)
    system.update(1, [])
    system.update(1, [])
    expect(unit.mode).toBe('patrol')
    expect(unit.position.x).toBeGreaterThan(2)
    expect(unit.position.y).toBeCloseTo(1, 1)
  })

  it('does not see through a gate, replans when opened, and interrupts search for a new visible visitor', () => {
    const mesh = createNavMesh(7, 3)
    for (let y = 0; y < 3; y++) {
      mesh.setBlocked(2, y, true)
    }
    const system = createPatrolSystem(mesh, [guard])
    const unit = system.units[0]!
    system.update(0.25, [target(3, 1)])
    expect(unit.mode).toBe('patrol')
    expect(unit.blocked).toBe(true)
    expect(unit.position).toEqual({ x: 1, y: 1 })
    mesh.setBlocked(2, 1, false)
    system.update(0.1, [])
    expect(unit.blocked).toBe(false)
    expect(unit.position.x).toBeGreaterThan(1)
    system.update(0.1, [target(3, 1)])
    expect(unit.mode).toBe('chase')
    system.update(0.1, [])
    expect(unit.mode).toBe('search')
    system.update(0.1, [{ ...target(0, 1), id: 'other' }])
    expect(unit.targetId).toBe('other')
    expect(unit.velocity.x).toBeLessThan(0)
    expect(unit.velocity.y).toBeCloseTo(0)
  })

  it('approaches a visible target against a wall without requiring space at its center', () => {
    const mesh = createNavMesh(5, 3)
    mesh.setBlocked(3, 1, true)
    const system = createPatrolSystem(mesh, [{ ...guard, waypoints: [{ x: 1, y: 1 }], radius: 0.3, stopDistance: 0.75 }])
    const visitor = target(2.4, 1)
    expect(mesh.contains(visitor.position, 0.3)).toBe(false)
    system.update(1, [visitor])
    const unit = system.units[0]!
    expect(unit.mode).toBe('chase')
    expect(unit.blocked).toBe(false)
    expect(unit.position.x).toBeCloseTo(1.65)
    expect(unit.destination.x).toBe(2.4)
    expect(mesh.contains(unit.position, 0.3)).toBe(true)
    system.update(0.1, [visitor])
    expect(unit.velocity.x).toBeCloseTo(0)
  })

  it('keeps a shared search destination from trapping several guards in search forever', () => {
    const mesh = createNavMesh(8, 5)
    const system = createPatrolSystem(mesh, [
      { ...guard, waypoints: [{ x: 1, y: 2 }] },
      { ...guard, id: 'fern', waypoints: [{ x: 5, y: 2 }] },
    ])
    system.update(0.25, [target(3, 2)])
    expect(system.units.map(unit => unit.mode)).toEqual(['chase', 'chase'])
    for (let i = 0; i < 12; i++) {
      system.update(1, [])
    }
    expect(system.units.map(unit => unit.mode)).toEqual(['patrol', 'patrol'])
    expect(system.units[0]!.position.x).toBeCloseTo(1, 1)
    expect(system.units[1]!.position.x).toBeCloseTo(5, 1)
  })

  it('checks placement and identity, leaves external inputs untouched and releases state', () => {
    const mesh = createNavMesh(7, 3)
    expect(() => createPatrolSystem(mesh, [guard, guard])).toThrow(/duplicate/i)
    expect(() => createPatrolSystem(mesh, [{ ...guard, waypoints: [] }])).toThrow()
    expect(() => createPatrolSystem(mesh, [{ ...guard, radius: 0.51 }])).toThrow()
    const points = [{ x: 1, y: 1 }, { x: 4, y: 1 }]
    const system = createPatrolSystem(mesh, [{ ...guard, waypoints: points }])
    points[1]!.x = 0
    system.update(0.5, [])
    expect(system.units[0]!.position.x).toBeGreaterThan(1)
    expect(system.units[0]!.destination.x).toBe(4)
    system.dispose()
    expect(system.units).toEqual([])
    expect(() => system.update(0.1, [])).toThrow(/disposed/)
  })
})
