import type { CrowdAgent } from './crowd'
import { describe, expect, it } from 'vitest'
import { createCrowd } from './crowd'

function agent(id: string, x: number, y: number, vx: number, vy: number): CrowdAgent {
  return {
    id,
    position: { x, y },
    velocity: { x: 0, y: 0 },
    preferred: { x: vx, y: vy },
    radius: 0.25,
    maxSpeed: 2,
  }
}

// 检查两帧之间的最近距离，不能只看帧末是否重叠。
function advance(agents: CrowdAgent[], frames: number) {
  const crowd = createCrowd()
  let clearance = Infinity
  let excess = 0
  for (let frame = 0; frame < frames; frame++) {
    const starts = agents.map(a => ({ ...a.position }))
    crowd.step(agents, 0.1)
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i]
      const ax = a.position.x - starts[i].x
      const ay = a.position.y - starts[i].y
      excess = Math.max(excess, Math.hypot(ax, ay) - a.maxSpeed * 0.1)
      for (let j = 0; j < i; j++) {
        const b = agents[j]
        const dx = starts[i].x - starts[j].x
        const dy = starts[i].y - starts[j].y
        const vx = ax - (b.position.x - starts[j].x)
        const vy = ay - (b.position.y - starts[j].y)
        const d2 = vx * vx + vy * vy
        const t = d2 ? Math.min(1, Math.max(0, -(dx * vx + dy * vy) / d2)) : 0
        clearance = Math.min(clearance, Math.hypot(dx + vx * t, dy + vy * t) - a.radius - b.radius)
      }
    }
  }
  expect(clearance).toBeGreaterThanOrEqual(-1e-10)
  expect(excess).toBeLessThan(1e-10)
}

describe('crowd steering', () => {
  it('steers before contact and passes head-on without changing requested speeds', () => {
    const left = agent('left', -1.5, 0, 3, 0)
    const right = agent('right', 1.5, 0, -3, 0)
    advance([left, right], 1)
    expect(left.position.y * right.position.y).toBeLessThan(0)
    advance([left, right], 19)
    expect(left.position.x).toBeGreaterThan(1.5)
    expect(right.position.x).toBeLessThan(-1.5)
    expect(left.preferred).toEqual({ x: 3, y: 0 })
    expect(right.preferred).toEqual({ x: -3, y: 0 })
  })

  it('resolves a four-way crossing identically in reversed input order', () => {
    const agents = [agent('east', -2, 0, 2, 0), agent('north', 0, 2, 0, -2), agent('west', 2, 0, -2, 0), agent('south', 0, -2, 0, 2)]
    const reversed = structuredClone(agents).reverse()
    advance(agents, 30)
    advance(reversed, 30)
    expect(reversed.reverse()).toEqual(agents)
    for (const { position, preferred } of agents) {
      expect(position.x * preferred.x + position.y * preferred.y).toBeGreaterThan(4)
    }
  })

  it('walks around stationary discs without pushing them or preserving stale velocities', () => {
    const mover = agent('mover', -2, 0, 2, 0)
    const group = [agent('a', 0, -0.6, 0, 0), agent('b', 0, 0, 0, 0), agent('c', 0, 0.6, 0, 0)]
    group[0].velocity.y = 1
    advance([mover, ...group], 35)
    expect(mover.position.x).toBeGreaterThan(2)
    expect(group.map(a => a.position)).toEqual([{ x: 0, y: -0.6 }, { x: 0, y: 0 }, { x: 0, y: 0.6 }])
    expect(group[0].velocity.y).toBe(0)
  })

  it('does not tunnel past a small fixed disc at high speed', () => {
    const fast = { ...agent('fast', -2, 0, 60, 0), maxSpeed: 60, radius: 0.01 }
    const fixed = { ...agent('fixed', 0, 0, 1, 0), maxSpeed: 0, radius: 0.01 }
    advance([fixed, fast], 1)
    expect(fast.position.x).toBeGreaterThan(0)
    expect(fixed.position).toEqual({ x: 0, y: 0 })
  })

  it('respects swept wall clearance even when a blocked neighbour cannot move away', () => {
    const follower = agent('a', 0, 0, 2, 0)
    const leader = agent('b', 0.55, 0, 2, 0)
    const crowd = createCrowd({ lineClear: (a, b, radius) => a.y === b.y && b.x + radius <= 0.8 })
    crowd.step([follower, leader], 0.1)
    expect(leader.position).toEqual({ x: 0.55, y: 0 })
    expect(follower.position).toEqual({ x: 0, y: 0 })
    expect(follower.velocity).toEqual({ x: 0, y: 0 })
  })

  it('separates coincident discs within speed and wall limits and does nothing at zero time', () => {
    const a = agent('a', 0, 0, 0, 0)
    const b = agent('b', 0, 0, 0, 0)
    a.velocity.x = 1
    const crowd = createCrowd({ lineClear: (_from, to) => to.x >= 0 && to.y === 0 })
    crowd.step([a, b], 0)
    expect(a.velocity.x).toBe(1)
    expect([a.position.x, b.position.x]).toEqual([0, 0])
    crowd.step([a, b], 0.1)
    expect(a.position).toEqual({ x: 0, y: 0 })
    expect(b.position).toEqual({ x: 0.2, y: 0 })
    expect(b.velocity).toEqual({ x: 2, y: 0 })
    for (let i = 0; i < 4; i++) {
      crowd.step([a, b], 0.1)
    }
    expect(b.position.x).toBeCloseTo(0.5)
    expect(b.velocity.x).toBe(0)
  })

  it('normalizes preferred velocity and rejects bad input before moving any agent', () => {
    const a = agent('a', 1, 1, 3, 4)
    const b = agent('b', 4, 1, 0, 0)
    const crowd = createCrowd()
    for (const time of [-1, 0.11, Number.NaN, Infinity]) {
      expect(() => crowd.step([a], time)).toThrow(RangeError)
    }
    for (const invalid of [{ id: 'a' }, { radius: 0 }, { maxSpeed: -1 }, { position: { x: Infinity, y: 0 } }, { preferred: { x: 0, y: Number.NaN } }]) {
      expect(() => crowd.step([a, { ...b, ...invalid }], 0.1)).toThrow(RangeError)
    }
    expect(a.position).toEqual({ x: 1, y: 1 })
    crowd.step([a], 0.1)
    expect(a.velocity.x).toBeCloseTo(1.2)
    expect(a.velocity.y).toBeCloseTo(1.6)
    expect(a.position.x).toBeCloseTo(1.12)
    expect(a.position.y).toBeCloseTo(1.16)
  })
})
