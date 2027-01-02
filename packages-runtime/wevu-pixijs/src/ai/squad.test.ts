import { describe, expect, it } from 'vitest'
import { createNavMesh } from '../world/navMesh'
import { createSquad } from './squad'

const specs = ['c', 'a', 'b'].map((id, i) => ({ id, position: { x: 1, y: i + 2 }, radius: 0.25, speed: 2 }))

describe('squad orders', () => {
  it.each([
    ['line', 0, [[7, 2], [7, 3], [7, 4]]],
    ['column', Math.PI / 2, [[7, 4], [7, 3], [7, 2]]],
    ['wedge', 0, [[7, 3], [6, 2], [6, 4]]],
  ] as const)('rallies three members in input order: %s', (formation, heading, slots) => {
    const squad = createSquad(createNavMesh(10, 7), specs)
    expect(squad.rally({ x: 7, y: 3 }, heading, 1, formation)).toBe(true)
    expect(squad.members.map(m => m.id)).toEqual(['c', 'a', 'b'])
    for (let t = 0; t < 6; t++) {
      squad.step(1)
    }
    squad.members.forEach((member, i) => {
      expect(member.goal?.x).toBeCloseTo(slots[i]![0])
      expect(member.goal?.y).toBeCloseTo(slots[i]![1])
      expect(member.position.x).toBeCloseTo(slots[i]![0])
      expect(member.position.y).toBeCloseTo(slots[i]![1])
      expect(member).toMatchObject({ arrived: true, blocked: false, velocity: { x: 0, y: 0 } })
    })
  })

  it('preserves every running order if a later slot is walled off or overlaps another disc', () => {
    const mesh = createNavMesh(10, 7)
    mesh.setBlocked(8, 4, true)
    const squad = createSquad(mesh, specs)
    expect(squad.rally({ x: 5, y: 3 }, 0, 1, 'line')).toBe(true)
    squad.step(0.5)
    expect(squad.rally({ x: 8, y: 3 }, 0, 1, 'line')).toBe(false)
    expect(squad.rally({ x: 4, y: 3 }, 0, 0.4, 'column')).toBe(false)
    expect(squad.members.map(m => m.goal)).toEqual([{ x: 5, y: 2 }, { x: 5, y: 3 }, { x: 5, y: 4 }])
    squad.step(1)
    squad.step(1)
    expect(squad.members.every(m => m.arrived)).toBe(true)
  })

  it('reroutes around a new wall, stops for a sealed passage and resumes after reopening', () => {
    const mesh = createNavMesh(9, 5)
    const squad = createSquad(mesh, [specs[0]!])
    const member = squad.members[0]!
    squad.move(member.id, { x: 7, y: 2 })
    squad.step(0.25)
    for (let y = 0; y < 5; y++) {
      mesh.setBlocked(4, y, true)
    }
    squad.step(1)
    expect(member).toMatchObject({ blocked: true, arrived: false, velocity: { x: 0, y: 0 }, goal: { x: 7, y: 2 } })
    expect(member.position.x).toBeCloseTo(1.5)
    mesh.setBlocked(4, 0, false)
    let minY = Infinity
    for (let t = 0; t < 60; t++) {
      const { x, y } = member.position
      squad.step(0.1)
      minY = Math.min(minY, member.position.y)
      expect(Math.hypot(member.position.x - x, member.position.y - y)).toBeLessThanOrEqual(0.2 + 1e-9)
      expect(mesh.contains(member.position, 0.25)).toBe(true)
    }
    expect(minY).toBeLessThan(0.25)
    expect(member).toMatchObject({ blocked: false, arrived: true })
    mesh.setBlocked(7, 2, true)
    squad.step(0.1)
    expect(member).toMatchObject({ blocked: true, arrived: false })
    mesh.setBlocked(7, 2, false)
    squad.step(0.1)
    expect(member).toMatchObject({ blocked: false, arrived: true })
  })

  it('rejects unreachable but walkable slots and resumes the column when its corridor opens', () => {
    const mesh = createNavMesh(11, 1)
    const squad = createSquad(mesh, specs.map((spec, i) => ({ ...spec, position: { x: 2 - i, y: 0 } })))
    const center = { x: 8, y: 0 }
    mesh.setBlocked(5, 0, true)
    expect(squad.rally(center, 0, 1, 'column')).toBe(false)
    expect(squad.members.every(m => !m.goal)).toBe(true)
    mesh.setBlocked(5, 0, false)
    expect(squad.rally(center, 0, 1, 'column')).toBe(true)
    squad.step(0.5)
    mesh.setBlocked(5, 0, true)
    squad.step(0.1)
    expect(squad.members.every(m => m.blocked)).toBe(true)
    mesh.setBlocked(5, 0, false)
    for (let t = 0; t < 5; t++) {
      squad.step(1)
    }
    squad.members.forEach((member, i) => {
      expect(member.arrived).toBe(true)
      expect(member.position.x).toBeCloseTo(9 - i)
    })
  })

  it('keeps a zero-speed obstacle in place and recovers an unreachable individual order', () => {
    const mesh = createNavMesh(10, 7)
    const squad = createSquad(mesh, [{ ...specs[0]!, speed: 0 }, specs[1]!])
    squad.move('c', { x: 2, y: 2 })
    mesh.setBlocked(5, 3, true)
    squad.move('a', { x: 5, y: 3 })
    squad.step(1)
    expect(squad.members.every(m => m.blocked)).toBe(true)
    mesh.setBlocked(5, 3, false)
    squad.step(1)
    squad.step(1)
    expect(squad.members[0]).toMatchObject({ position: { x: 1, y: 2 }, blocked: true })
    expect(squad.members[1]).toMatchObject({ arrived: true, blocked: false })
  })

  it('shares avoidance for crossing orders without moving through one another', () => {
    const squad = createSquad(createNavMesh(9, 5), [specs[0]!, { ...specs[1]!, position: { x: 7, y: 2 } }])
    const left = squad.members[0]!
    const right = squad.members[1]!
    squad.move(left.id, right.position)
    squad.move(right.id, left.position)
    let clearance = Infinity
    for (let t = 0; t < 120; t++) {
      squad.step(1 / 30)
      clearance = Math.min(clearance, Math.hypot(left.position.x - right.position.x, left.position.y - right.position.y))
    }
    expect(clearance).toBeGreaterThanOrEqual(0.5 - 1e-9)
    expect(left.position.x).toBeCloseTo(7)
    expect(right.position.x).toBeCloseTo(1)
  })

  it('copies inputs, accepts repeated individual overrides and stops only the selected member', () => {
    const input = structuredClone(specs)
    const squad = createSquad(createNavMesh(10, 7), input)
    const first = squad.members[0]!
    const center = { x: 6, y: 3 }
    squad.rally(center, 0, 1, 'line')
    center.x = 0
    input[0]!.position.x = 8
    const goal = { x: 4, y: 2 }
    for (let i = 0; i < 10; i++) {
      squad.move(first.id, { x: 0, y: 2 })
      squad.move(first.id, goal)
      squad.step(0.05)
    }
    goal.x = 0
    expect(first.goal).toEqual({ x: 4, y: 2 })
    expect(first.position.x).toBeCloseTo(2)
    squad.step(0)
    expect(first.velocity.x).toBeCloseTo(2)
    squad.move(first.id, undefined)
    expect(first).toMatchObject({ velocity: { x: 0, y: 0 }, goal: undefined, blocked: false, arrived: false })
    squad.step(1)
    expect(first.position.x).toBeCloseTo(2)
    expect(squad.members[1]!.position.x).toBeCloseTo(4)
    expect(squad.members[1]!.goal).toEqual({ x: 6, y: 3 })
    expect(input[1]).toEqual(specs[1])
  })

  it('rejects invalid spawns, commands and times, and releases the live roster on disposal', () => {
    const mesh = createNavMesh(10, 7)
    expect(() => createSquad(mesh, [specs[0]!, { ...specs[1]!, id: 'c' }])).toThrow(RangeError)
    expect(() => createSquad(mesh, [specs[0]!, { ...specs[0]!, id: 'other' }])).toThrow(RangeError)
    const squad = createSquad(mesh, specs)
    const roster = squad.members
    expect(() => squad.move('missing', undefined)).toThrow(RangeError)
    expect(() => squad.move('a', { x: Infinity, y: 0 })).toThrow(RangeError)
    for (const time of [-0.1, 1.1, Number.NaN]) {
      expect(() => squad.step(time)).toThrow(RangeError)
    }
    squad.dispose()
    squad.dispose()
    expect(roster).toEqual([])
    expect(() => squad.step(0.1)).toThrow(/disposed/)
    expect(() => squad.rally({ x: 4, y: 2 }, 0, 1, 'line')).toThrow(/disposed/)
    expect(() => squad.move('a', undefined)).toThrow(/disposed/)
  })
})
