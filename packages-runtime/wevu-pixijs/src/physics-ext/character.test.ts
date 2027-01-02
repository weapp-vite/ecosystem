import type { XYZ } from '../3d/rotationTypes'
import { describe, expect, it } from 'vitest'
import { createCharacterWorld3D } from './character'

const step = 1 / 120
const start = { position: [0, 0.9, 0] as const, radius: 0.32, halfLength: 0.58, stepHeight: 0.32 }
const platform = { positions: [-4, 0, -4, 4, 0, -4, -4, 0, 4, 4, 0, 4], indices: [0, 2, 1, 1, 2, 3] }
function block(width: number, height: number, depth: number): XYZ[] {
  return Array.from({ length: 8 }, (_, i) => [
    ((i & 1 ? 1 : -1) * width) / 2,
    ((i & 2 ? 1 : -1) * height) / 2,
    ((i & 4 ? 1 : -1) * depth) / 2,
  ])
}
function stage(height: number, roof = false) {
  const w = createCharacterWorld3D()
  w.addMesh(platform)
  w.addHull({ mass: 0, points: block(5, height, 2), position: [0, height / 2, 2] })
  if (roof) {
    w.addHull({ mass: 0, points: block(4, 0.2, 4), position: [0, 2, 1] })
  }
  const a = w.addCharacter(start)
  a.setInput({ z: 2 })
  let climbs = 0
  let last = 0
  for (let i = 0; i < 96; i++) {
    w.step()
    if (a.climbed > 0) {
      climbs++
    }
    expect(a.position[2] - last).toBeLessThanOrEqual(step * 2 + 1e-7)
    last = a.position[2]
  }
  return { a, climbs }
}
describe('角色运动与遮挡', () => {
  it('在行程上限内逐步跨棱，不超出水平速度；高一级或头顶空间不足则阻挡', () => {
    const { a, climbs } = stage(0.32)
    expect(climbs).toBe(1)
    expect(a.grounded).toBe(true)
    expect(a.position[1]).toBeCloseTo(1.22, 5)
    expect(a.position[2]).toBeCloseTo(1.6, 5)
    for (const test of [stage(0.321), stage(0.24, true)]) {
      expect(test.climbs).toBe(0)
      expect(test.a.position[2]).toBeLessThan(1)
      expect(test.a.position[1]).toBeCloseTo(0.9)
    }
  })
  it('沿陡壁滑行并保留切向距离，高速位移也不能穿过薄壁', () => {
    const w = createCharacterWorld3D()
    w.addMesh(platform)
    w.addHull({ mass: 0, points: block(6, 3, 0.02), position: [0, 1.5, 1] })
    const a = w.addCharacter(start)
    a.setInput({ x: 3, z: 440 })
    w.step()
    expect(a.position[0]).toBeCloseTo(3 * step)
    expect(a.position[2]).toBeCloseTo(0.67)
    expect(a.grounded).toBe(true)
  })
  it('跳跃请求只消耗一次，碰顶后回落，重置清除半步余量和输入', () => {
    const w = createCharacterWorld3D()
    w.addMesh(platform)
    w.addHull({ mass: 0, points: block(5, 0.2, 4), position: [0, 2.2, 0] })
    const a = w.addCharacter(start)
    a.jump()
    w.advance(step / 2)
    expect(a.grounded).toBe(true)
    let hits = 0
    for (let i = 0; i < 100; i++) {
      w.advance(step)
      if (i === 1) {
        a.jump()
      }
      expect(a.position[1]).toBeLessThanOrEqual(1.200001)
      if (a.ceiling) {
        hits++
      }
    }
    expect(hits).toBe(1)
    expect(a.grounded).toBe(true)
    expect(a.velocity[1]).toBeCloseTo(0)
    a.jump()
    w.reset()
    w.advance(step / 2)
    expect(w.tick).toBe(0)
    w.advance(step / 2)
    expect(a.grounded).toBe(true)
  })
  it('随旋转、平移支点运动；跳离后保留实际支点速度，可关闭继承', () => {
    for (const inheritVelocity of [true, false]) {
      const w = createCharacterWorld3D()
      const b = w.addMesh({ ...platform, velocity: [1, 0.5, 0], angularVelocity: [0, Math.PI / 2, 0] })
      const a = w.addCharacter({ ...start, position: [1, 0.9, 0], inheritVelocity })
      for (let i = 0; i < 120; i++) {
        w.step()
      }
      expect(a.ground).toBe(b)
      expect(a.position[0]).toBeCloseTo(1, 5)
      expect(a.position[1]).toBeCloseTo(1.4, 5)
      expect(a.position[2]).toBeCloseTo(-1, 5)
      a.jump()
      w.step()
      expect(a.grounded).toBe(false)
      expect(a.velocity[0]).toBeCloseTo(inheritVelocity ? 1 - Math.PI / 2 : 0, 3)
      expect(a.velocity[1]).toBeCloseTo(5 - 9.81 * step + (inheritVelocity ? 0.5 : 0), 4)
    }
  })
  it('平台不能把角色横移穿墙；删除承载体会清空支撑，重置不复活已删对象', () => {
    const w = createCharacterWorld3D()
    const moving = w.addMesh({ ...platform, velocity: [3, 0, 0] })
    w.addHull({ points: block(0.1, 3, 5), mass: 0, position: [1, 1, 0] })
    const a = w.addCharacter(start)
    for (let n = 0; n < 80; n++) {
      w.step()
    }
    expect(a.position[0]).toBeCloseTo(0.63)
    expect(a.ground).toBe(moving)
    w.remove(moving)
    expect(a.grounded).toBe(false)
    w.reset()
    w.step()
    expect(a.position[1]).toBeLessThan(0.9)
  })
  it('跟随镜头按动态障碍物缩短并在移除后逐渐恢复；释放目标后不再绑定世界', () => {
    const w = createCharacterWorld3D()
    w.addMesh(platform)
    const a = w.addCharacter(start)
    const camera = w.createCamera(a, { pitch: 0 })
    const wall = w.addHull({ points: block(4, 4, 0.1), mass: 0, position: [0, 1, -2] })
    w.step()
    expect(camera.occluded).toBe(true)
    expect(camera.distance).toBeCloseTo(1.75, 5)
    w.remove(wall)
    w.step()
    expect(camera.distance).toBeGreaterThan(1.75)
    expect(camera.distance).toBeLessThan(5)
    w.reset()
    expect(camera.distance).toBe(5)
    expect(w.removeCharacter(a)).toBe(true)
    expect(w.removeCamera(camera)).toBe(false)
    expect(() => a.jump()).toThrow('detached')
    expect(() => w.createCamera(a)).toThrow('Unknown')
    w.dispose()
    expect(() => w.addCharacter(start)).toThrow('disposed')
  })
})
