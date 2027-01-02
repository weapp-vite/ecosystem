import { describe, expect, it } from 'vitest'
import { createNavMesh } from './navMesh'

const origin = { x: 0, y: 0 }

describe('navigation mesh', () => {
  it('merges open spans across rows regardless of positive cost and shortcuts visible portals', () => {
    const mesh = createNavMesh(4, 3, [1, 2, 0.5, 1, 1, 1, 100, 1, 0, 1, 1, 0])
    expect(mesh.regions).toEqual([
      { left: -0.5, top: -0.5, right: 3.5, bottom: 1.5 },
      { left: 0.5, top: 1.5, right: 2.5, bottom: 2.5 },
    ])
    const start = { x: 0.85, y: 0.1 }
    const end = { x: 1.8, y: 2.15 }
    expect(mesh.findPath(start, end, 0.3)).toEqual([start, end])
    expect(mesh.findPath(start, start)).toEqual([start])
  })

  it('tests swept discs against rounded corners, not just endpoints or inflated boxes', () => {
    const mesh = createNavMesh(3, 3)
    mesh.setBlocked(1, 1, true)
    const a = { x: 0, y: 0.45 }
    const b = { x: 0.45, y: 0 }
    expect(mesh.contains(a, 0.4)).toBe(true)
    expect(mesh.contains(b, 0.4)).toBe(true)
    // 最近距离为 0.55 / √2，位于线段中点。
    expect(mesh.lineClear(a, b, 0.38)).toBe(true)
    expect(mesh.lineClear(b, a, 0.4)).toBe(false)
    expect(mesh.findPath(a, b, 0.4)).toEqual([a, origin, b])
    const edge = { x: -0.15, y: 1 }
    expect(mesh.contains(edge, 0.4)).toBe(false)
    expect(mesh.lineClear(edge, edge, 0.4)).toBe(false)
    expect(mesh.findPath(edge, origin, 0.4)).toEqual([])
    const nearWall = { x: 0.2, y: 1.15 }
    expect(mesh.contains(nearWall, 0.35)).toBe(false)
    expect(mesh.lineClear(nearWall, nearWall, 0.35)).toBe(false)
    expect(mesh.findPath(origin, nearWall, 0.35)).toEqual([])
  })

  it('routes around a single corner but never connects diagonally touching regions', () => {
    const mesh = createNavMesh(2, 2, [1, 0, 1, 1])
    const goal = { x: 1, y: 1 }
    expect(mesh.lineClear(origin, goal)).toBe(false)
    const a = { x: 0.1, y: 0.1 }
    const b = { x: 0.8, y: 0.8 }
    expect(mesh.lineClear(a, b)).toBe(false)
    expect(mesh.lineClear(b, a)).toBe(false)
    expect(mesh.findPath(origin, goal, 0.4)).toEqual([origin, { x: 0, y: 1 }, goal])
    mesh.setBlocked(0, 1, true)
    expect(mesh.findPath(origin, goal)).toEqual([])
    expect(mesh.findPath(goal, origin, 0.4)).toEqual([])
    mesh.setBlocked(0, 1, true)
    mesh.setBlocked(0, 0, false)
    expect(mesh.revision).toBe(1)
    mesh.setBlocked(1, 0, false)
    expect(mesh.revision).toBe(2)
    expect(mesh.findPath(origin, goal)).toEqual([origin, { x: 1, y: 0 }, goal])
    mesh.setBlocked(0, 1, false)
    expect(mesh.regions).toEqual([{ left: -0.5, top: -0.5, right: 1.5, bottom: 1.5 }])
    expect(mesh.lineClear(origin, goal)).toBe(true)
    mesh.setBlocked(1, 1, true)
    expect(mesh.findPath(origin, goal)).toEqual([])
  })

  it.each([0, 0.2, 0.4])('keeps a disc of radius %s inside a one-cell U turn', (radius) => {
    const sides = [1, 0, 0, 0, 1]
    const mesh = createNavMesh(5, 4, [...sides, ...sides, ...sides, 1, 1, 1, 1, 1])
    const start = { x: -0.05, y: 0.15 }
    const end = { x: 4.06, y: 0.25 }
    const path = mesh.findPath(start, end, radius)
    expect(path[0]).toEqual(start)
    expect(path[path.length - 1]).toEqual(end)
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1]
      const b = path[i]
      expect(mesh.lineClear(a, b, radius)).toBe(true)
      // 独立测量折线到 U 形内墙和外框的距离，避免与碰撞查询共享误差。
      let clearance = Infinity
      for (let step = 0; step <= 40; step++) {
        const x = a.x + (b.x - a.x) * step / 40
        const y = a.y + (b.y - a.y) * step / 40
        const wall = Math.hypot(Math.max(0.5 - x, x - 3.5, 0), Math.max(y - 2.5, 0))
        clearance = Math.min(clearance, wall, x + 0.5, 4.5 - x, y + 0.5, 3.5 - y)
      }
      expect(clearance).toBeGreaterThan(radius)
    }
  })

  it('rejects invalid grids and edits without aliasing neighboring rows', () => {
    expect(() => createNavMesh(2, 2, [1])).toThrow(RangeError)
    expect(() => createNavMesh(1, 1, [Number.NaN])).toThrow(RangeError)
    expect(() => createNavMesh(1, 1, [-1])).toThrow(RangeError)
    const mesh = createNavMesh(2, 2)
    expect(() => mesh.setBlocked(2, 0, true)).toThrow(RangeError)
    expect(mesh.contains({ x: 0, y: 1 })).toBe(true)
    expect(mesh.revision).toBe(0)
  })
})
