import { describe, expect, it } from 'vitest'
import { createNavigationGrid, createPathAgent } from './navigation'

const start = { x: 0, y: 0 }
const end = { x: 3, y: 0 }

describe('weighted navigation', () => {
  it('takes a longer, cheaper path even when the minimum cost drops below one after creation', () => {
    const costs = new Float64Array(8).fill(1)
    const grid = createNavigationGrid(4, 2, costs)
    costs[1] = 0
    expect(grid.findPath(start, end)).toEqual([start, { x: 1, y: 0 }, { x: 2, y: 0 }, end])
    for (let x = 0; x < 4; x++) {
      grid.setCost(x, 1, 0.1)
    }
    expect(grid.findPath(start, end)).toEqual([start, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, end])
    grid.setCost(1, 1, 0.1)
    expect(grid.revision).toBe(4)
  })

  it('prices diagonal steps by length and never squeezes past a single wall', () => {
    const goal = { x: 1, y: 1 }
    const grid = createNavigationGrid(2, 2, [1, 0.5, 1, 2])
    const diagonal = { diagonal: true }
    expect(grid.findPath(start, goal, diagonal)).toEqual([start, { x: 1, y: 0 }, goal])
    grid.setCost(1, 0, 1)
    expect(grid.findPath(start, goal, diagonal)).toEqual([start, goal])
    grid.setCost(0, 1, 0)
    expect(grid.findPath(start, goal, diagonal)).toEqual([start, { x: 1, y: 0 }, goal])
    grid.setCost(1, 0, 0)
    expect(grid.findPath(start, goal, diagonal)).toEqual([])
    expect(grid.findPath(start, start)).toEqual([start])
    grid.setCost(0, 0, 0)
    expect(grid.findPath(start, start)).toEqual([])
  })

  it('rejects invalid dimensions, aliased addresses and invalid costs without changing the grid', () => {
    expect(() => createNavigationGrid(2, 1, [0])).toThrow(RangeError)
    expect(() => createNavigationGrid(1, 1, [-1])).toThrow(RangeError)
    expect(() => createNavigationGrid(1e8, 1e8)).toThrow(RangeError)
    const grid = createNavigationGrid(2, 2)
    expect(() => grid.setCost(2, 0, 0)).toThrow(RangeError)
    expect(() => grid.setCost(0, 1, Number.NaN)).toThrow(RangeError)
    expect(() => grid.findPath(start, { x: 0, y: 0.5 })).toThrow(RangeError)
    expect(grid.cost(0, 1)).toBe(1)
    expect(grid.revision).toBe(0)
  })
})

describe('path agent', () => {
  it('spends the whole distance budget around corners and stops exactly at its destination', () => {
    const grid = createNavigationGrid(3, 2, [1, 0, 1, 1, 1, 1])
    const agent = createPathAgent(grid, start, 2)
    expect(agent.status).toBe('idle')
    expect(agent.moveTo({ x: 2, y: 0 })).toBe(true)
    agent.advance(1.25)
    expect(agent.position).toEqual({ x: 1.5, y: 1 })
    expect(agent.status).toBe('moving')
    agent.advance(10)
    expect(agent.position).toEqual({ x: 2, y: 0 })
    expect(agent.status).toBe('arrived')
    expect(agent.moveTo({ x: 2, y: 0 })).toBe(true)
    expect(agent.status).toBe('arrived')
  })

  it('finishes on the last frame despite fractional motion rounding', () => {
    const agent = createPathAgent(createNavigationGrid(2, 1), start, 1)
    agent.moveTo({ x: 1, y: 0 })
    for (let i = 0; i < 10; i++) {
      agent.advance(0.1)
    }
    expect(agent.status).toBe('arrived')
    expect(agent.position.x).toBe(1)
  })

  it('retreats on the current edge before taking a detour when a tower blocks the next cell', () => {
    const grid = createNavigationGrid(4, 2)
    const agent = createPathAgent(grid, start, 1)
    agent.moveTo(end)
    agent.advance(0.75)
    grid.setCost(1, 0, 0)
    agent.advance(0.25)
    expect(agent.position).toEqual({ x: 0.5, y: 0 })
    expect(agent.path[1]).toEqual({ x: 0, y: 1 })
    agent.advance(1)
    expect(agent.position).toEqual({ x: 0, y: 0.5 })
    agent.advance(4.5)
    expect(agent.position).toEqual(end)
    expect(agent.status).toBe('arrived')
  })

  it('waits while blocked, then resumes from the same fractional position and honors a replacement goal', () => {
    const grid = createNavigationGrid(4, 1)
    const agent = createPathAgent(grid, start, 1)
    const target = { ...end }
    agent.moveTo(target)
    target.x = 0
    agent.advance(1.5)
    grid.setCost(2, 0, 0)
    agent.advance(1)
    expect(agent.status).toBe('blocked')
    expect(agent.position.x).toBe(1.5)
    expect(agent.path).toEqual([])
    grid.setCost(2, 0, 1)
    agent.advance(0.25)
    expect(agent.position.x).toBe(1.75)
    agent.moveTo(start)
    agent.advance(1.75)
    expect(agent.position).toEqual(start)
    expect(agent.status).toBe('arrived')
    grid.setCost(3, 0, 0)
    expect(agent.moveTo(end)).toBe(false)
    grid.setCost(3, 0, 1)
    agent.advance(3)
    expect(agent.position).toEqual(end)
  })

  it('can escape a closed trailing endpoint and rejects invalid time without losing its route', () => {
    const grid = createNavigationGrid(4, 1)
    expect(() => createPathAgent(grid, start, 0)).toThrow(RangeError)
    const agent = createPathAgent(grid, start, 1)
    agent.moveTo(end)
    agent.advance(0.25)
    grid.setCost(0, 0, 0)
    expect(() => agent.advance(-1)).toThrow(RangeError)
    agent.advance(0.5)
    expect(agent.position.x).toBe(0.75)
    agent.advance(2.25)
    expect(agent.status).toBe('arrived')
  })
})
