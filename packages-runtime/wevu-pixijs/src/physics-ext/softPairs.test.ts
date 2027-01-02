import type { XYZ } from '../3d/rotationTypes'
import { describe, expect, it } from 'vitest'
import { add } from '../3d/rigidMath'
import { particles } from '../studio/particles/step'
import { createSoftPairs } from './softPairs'

const cell = [[0, 1, 2, 3]]
const base: XYZ[] = [[-1, -1, 0], [1, -1, 0], [0, 1, 0], [0, 0, -1]]
const tip: XYZ[] = [[0, 0, 0.05], [-1, 0, 2], [1, 0, 2], [0, 1, 2]]
function group(positions: XYZ[], pinned?: number[]) {
  return particles({ positions }, 1 / 120, pinned).run({}, {})
}

describe('软体组接触', () => {
  it('仅在开启自碰撞时分离共面相邻单元的非邻接尖端，不推开同单元的短边', () => {
    const pairs = createSoftPairs()
    const state = group([[0, 0, 0], [0.08, 0, 0], [0, 1, 0], [0.02, 0.2, 0.04], [0.02, 0.2, -0.04]])
    const cells = [...cell, [4, 2, 0, 1]]
    const hits: boolean[] = []
    pairs.attach(state, cells, 0.06, 0, 0, false)
    pairs.solve(true, self => hits.push(self))
    expect(state.positions[3]![2]).toBe(0.04)
    pairs.attach(state, cells, 0.06, 0, 0, true)
    pairs.solve(false, self => hits.push(self))
    expect(hits).toEqual([true])
    expect(state.positions[3]![2]).toBeCloseTo(0.06)
    expect(state.positions[4]![2]).toBeCloseTo(-0.06)
    expect(state.positions[1]).toEqual([0.08, 0, 0])
  })

  it('非邻接表面可自碰撞，穿入单元的质点由最近外表面推出，固定面不漂移', () => {
    const pairs = createSoftPairs()
    const state = group([...base, [0.1, -0.1, -0.15]], [0, 1, 2, 3])
    state.view.impulse([0, 0, -2], 4)
    pairs.attach(state, cell, 0.025, 0, 0.5, true)
    const hits: number[] = []
    pairs.solve(false, (self, impulse) => hits.push(self ? impulse : -1))
    expect(hits).toEqual([3])
    expect(state.positions.slice(0, 4)).toEqual(base)
    expect(state.positions[4]![2]).toBeCloseTo(0.05)
    expect(state.velocities[4]![2]).toBeCloseTo(1)
  })

  it('两种注册顺序都只响应一次面中央冲击，按重心分配摩擦与反弹并守恒动量', () => {
    for (const reverse of [true, false]) {
      const pairs = createSoftPairs()
      const a = group(base)
      const b = group(tip)
      b.view.impulse([2, 0, -2], 0)
      for (const state of reverse ? [b, a] : [a, b]) {
        pairs.attach(state, cell, 0.05, 0.25, 0.5, false)
      }
      const hits: number[] = []
      pairs.solve(false, (_, impulse) => hits.push(impulse))
      expect(b.positions[0]).toEqual(tip[0])
      pairs.solve(true, (self, impulse) => hits.push(self ? -1 : impulse))
      const impulse = 3 / (1 + 0.25 ** 2 * 2 + 0.5 ** 2)
      expect(hits).toHaveLength(1)
      expect(hits[0]).toBeCloseTo(impulse)
      expect(a.velocities[0]![2]).toBeCloseTo(-impulse * 0.25)
      expect(a.velocities[2]![2]).toBeCloseTo(-impulse * 0.5)
      expect(a.velocities[3]).toEqual([0, 0, 0])
      expect(b.velocities[0]![0]).toBeCloseTo(2 - impulse * 0.25)
      const momentum: XYZ = [0, 0, 0]
      for (const v of [...a.velocities, ...b.velocities]) {
        add(momentum, v, 1)
      }
      expect(momentum[0]).toBeCloseTo(2)
      expect(momentum[2]).toBeCloseTo(-2)
    }
  })

  it('共棱两侧只解算一次，半固定棱按自由端的重心权重平方计算逆质量', () => {
    const pairs = createSoftPairs()
    const wall = group([[0, 0, 0], [2, 0, 0], [0, 2, 0], [0, 0, 2]], [0, 2, 3])
    const point = group([[1, -0.03, -0.04]])
    point.view.impulse([0, 0.6, 0.8])
    pairs.attach(wall, cell, 0.05, 0, 0, false)
    pairs.attach(point, [], 0.05, 0, 0, false)
    const hits: number[] = []
    pairs.solve(true, (_, impulse) => hits.push(impulse))
    expect(hits).toHaveLength(1)
    expect(hits[0]).toBeCloseTo(1 / 1.25)
    expect(wall.positions[0]).toEqual([0, 0, 0])
    expect(wall.velocities[1]![1]).toBeCloseTo(0.24)
    expect(wall.velocities[1]![2]).toBeCloseTo(0.32)
    expect(point.positions[0]![2]).toBeCloseTo(-0.072)
  })

  it('顶点重合时按接近方向分离，固定点、边界及移除后重建的索引均生效', () => {
    const pairs = createSoftPairs()
    const fixed = group([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], [0, 1, 2, 3])
    const free = particles({ positions: [[0, 0, 0]], bounds: { min: [-1, -1, -0.1], max: [1, 1, 0] } }, 1 / 120).run({}, {})
    free.view.impulse([0, 0, 1])
    pairs.attach(free, [], 0.08, 0, 1, false)
    pairs.attach(fixed, cell, 0.06, 0, 1, false)
    const hits: number[] = []
    pairs.solve(true, (_, impulse) => hits.push(impulse))
    expect(hits).toEqual([2])
    expect(fixed.positions[0]).toEqual([0, 0, 0])
    expect(free.positions[0]).toEqual([0, 0, -0.1])
    expect(free.velocities[0]![2]).toBe(0)
    free.reset()
    pairs.detach(fixed)
    const other = group([[0, 0, -0.05]])
    pairs.attach(other, [], 0.02, 0, 0, false)
    pairs.solve(true, (_, impulse) => hits.push(impulse))
    expect(hits).toEqual([2, 0])
    expect(other.positions[0]![2]).toBeCloseTo(-0.075)
    other.reset()
    pairs.clear()
    pairs.solve(true, (_, impulse) => hits.push(impulse))
    expect(other.positions[0]![2]).toBe(-0.05)
  })
})
