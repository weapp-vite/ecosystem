import type { XYZ } from '../3d/rotationTypes'
import type { WheelOptions3D } from '../physicsVehicle'
import { describe, expect, it } from 'vitest'
import { createVehicleWorld3D } from '../physicsVehicle'

const step = 1 / 120
const down = [0, -9.81, 0] as const
const zero = [0, 0, 0] as const
const wheels: WheelOptions3D[] = Array.from({ length: 4 }, (_, i) => ({
  mount: [i & 1 ? 0.85 : -0.85, 0, i < 2 ? 1.2 : -1.2],
  steer: i < 2 ? 1 : 0,
  handbrake: i >= 2,
}))
const points: XYZ[] = Array.from({ length: 8 }, (_, i) => [i & 1 ? 0.8 : -0.8, i & 2 ? 0.21 : -0.21, i & 4 ? 1.6 : -1.6])
const floor = { positions: [-60, 0, -60, 60, 0, -60, 60, 0, 60, -60, 0, 60], indices: [0, 2, 1, 0, 3, 2], friction: 1 }
const spec = { points, mass: 1000, position: [0, 0.66, 0] as const }
function scene(friction = 1, gravity: readonly [number, number, number] = down) {
  const w = createVehicleWorld3D({ step, gravity, maxSteps: 12 })
  const road = w.addMesh({ ...floor, friction })
  const body = w.addHull(spec)
  const v = w.addVehicle(body, { wheels })
  function steps(n: number) {
    for (let i = 0; i < n; i++) {
      w.step()
    }
  }
  return { w, v, body, road, steps }
}

describe('三维车辆动力学', () => {
  it('静态车重由四个独立弹簧平衡，轮心与当前安装点相符', () => {
    const { v, body, steps } = scene()
    steps(420)
    expect(v.grounded).toBe(4)
    expect(Math.abs(body.velocity[1])).toBeLessThan(1e-5)
    expect(v.wheels.reduce((s, t) => s + t.normalForce, 0)).toBeCloseTo(body.mass * 9.81, 2)
    for (const t of v.wheels) {
      expect(t.compression).toBeGreaterThan(0.06)
      expect(t.length + t.compression).toBeCloseTo(0.39)
      expect(t.mount[1] - t.center[1]).toBeCloseTo(t.length)
      expect(t.center[1]).toBeCloseTo(0.34, 4)
    }
  })
  it('离地只会空转，移除地面立即清除接触；重力仍由同一固定步施加', () => {
    const { v, w, road, body } = scene()
    w.step()
    expect(v.grounded).toBe(4)
    w.remove(road)
    expect(v.grounded).toBe(0)
    const vy = body.velocity[1]
    v.setInput({ throttle: 1 })
    w.advance(6 * step)
    expect(v.wheels[0]!.angularSpeed).toBeGreaterThan(0)
    expect(v.speed).toBeCloseTo(0)
    expect(body.velocity[1]).toBeCloseTo(vy - 6 * step * 9.81)
    for (const t of v.wheels) {
      expect(t.driveForce).toBe(0)
      expect(t.ground).toBeUndefined()
    }
  })
  it('转向靠受力点产生偏航而非强设朝向，左右镜像轨迹一致并自动回正', () => {
    const [l, r] = [-1, 1].map((steering) => {
      const s = scene()
      s.v.setInput({ throttle: 1 })
      s.steps(100)
      s.v.setInput({ throttle: 0.4, steering })
      s.steps(54)
      return s
    })
    expect(r!.body.position[0]).toBeGreaterThan(0.1)
    expect(r!.body.axes[2]![0]).toBeGreaterThan(0.1)
    expect(l!.body.position[0]).toBeCloseTo(-r!.body.position[0], 7)
    expect(l!.v.wheels[2]!.steering).toBeCloseTo(0, 12)
    r!.v.setInput({})
    r!.steps(40)
    expect(r!.v.wheels[0]!.steering).toBeCloseTo(0)
  })
  it('低附着力限制纵横合力；无摩擦路面不可凭空提速', () => {
    for (const friction of [0, 0.16, 1]) {
      const { v, w } = scene(friction)
      v.setInput({ throttle: 1, steering: 0.5 })
      let slip = false
      for (let i = 0; i < 80; i++) {
        w.step()
        for (const t of v.wheels) {
          expect(Math.hypot(t.driveForce, t.sideForce)).toBeLessThanOrEqual(t.normalForce * friction + 1e-7)
          slip ||= t.skid
        }
      }
      if (!friction) {
        expect(v.speed).toBeCloseTo(0)
      }
      else {
        expect(v.speed).toBeGreaterThan(0.5)
      }
      if (friction < 0.2) {
        expect(slip).toBe(true)
      }
    }
  })
  it('手刹只锁指定后轮；空中前轮保留滚动惯性，倒车受负扭矩驱动', () => {
    const { v, w, road, steps } = scene(1, zero)
    w.remove(road)
    v.setInput({ throttle: 1 })
    steps(10)
    const speed = v.wheels[0]!.angularSpeed
    v.setInput({ handbrake: 1 })
    steps(10)
    expect(v.wheels[0]!.angularSpeed).toBe(speed)
    expect(v.wheels[2]!.angularSpeed).toBe(0)
    const reverse = scene()
    reverse.v.setInput({ throttle: -1 })
    reverse.steps(60)
    expect(reverse.v.speed).toBeLessThan(-1)
  })
  it('动态平台承受相反的悬挂与驱动冲量，运动地面可带动车身', () => {
    const w = createVehicleWorld3D({ gravity: zero })
    const road = w.addMesh({ ...floor, mass: 3000, inertia: [10000, 10000, 10000], velocity: [0, 0, 3] })
    const body = w.addHull(spec)
    const v = w.addVehicle(body, { wheels })
    w.step()
    expect(body.velocity[1]).toBeGreaterThan(0)
    expect(road.velocity[1]).toBeLessThan(0)
    expect(v.speed).toBeGreaterThan(0)
    for (let k = 0; k < 3; k++) {
      expect(body.mass * body.velocity[k]! + road.mass * road.velocity[k]!).toBeCloseTo(k === 2 ? 9000 : 0, 8)
    }
  })
  it('重置清空操作与轮速，半帧累加和等价单步重放一致', () => {
    const { v, w, body, steps } = scene()
    v.setInput({ throttle: 1, steering: 0.3 })
    steps(4)
    const before = [...body.position, ...body.velocity, v.wheels[0]!.spin]
    w.advance(step / 2)
    w.reset()
    expect(v.wheels[0]!.spin).toBe(0)
    expect(v.grounded).toBe(0)
    w.advance(step / 2)
    expect(w.tick).toBe(0)
    w.advance(step / 2)
    expect(v.speed).toBe(0)
    w.reset()
    v.setInput({ throttle: 1, steering: 0.3 })
    w.advance(step * 4)
    expect([...body.position, ...body.velocity, v.wheels[0]!.spin]).toEqual(before)
  })
  it('连接禁碰过滤悬架；破碎只暂时卸载，显式删除和销毁不可复活', () => {
    const { v, w, body, road } = scene()
    const cable = w.addJoint(road, body, { type: 'rope', length: 100 })
    w.step()
    expect(v.grounded).toBe(0)
    w.removeJoint(cable)
    w.step()
    expect(v.grounded).toBe(4)
    w.shatter(body)
    expect(v.active).toBe(false)
    expect(() => v.setInput({ brake: 1 })).toThrow('detached')
    w.reset()
    expect(v.active).toBe(true)
    expect(w.removeVehicle(v)).toBe(true)
    w.reset()
    expect(v.active).toBe(false)
    expect(w.size).toBe(2)
    const fresh = w.addVehicle(body, { wheels })
    expect(w.removeVehicle(v)).toBe(false)
    w.remove(body)
    expect(fresh.active).toBe(false)
    const last = w.addVehicle(w.addHull(spec), { wheels })
    w.dispose()
    expect(last.active).toBe(false)
  })
  it('拒绝外部底盘、重复挂载、非法行程与非有限输入，失败不会覆盖原操作', () => {
    const { w, body, road, v } = scene()
    expect(() => w.addVehicle(body, { wheels })).toThrow('already')
    expect(() => w.addVehicle(scene().body, { wheels })).toThrow('Unknown')
    expect(() => w.addVehicle(road, { wheels })).toThrow('dynamic')
    const spare = w.addHull({ ...spec, position: [4, 1, 0] })
    expect(() => w.addVehicle(spare, { wheels: [{ mount: zero, travel: 1, restLength: 0.2 }] })).toThrow('travel')
    v.setInput({ throttle: 1 })
    expect(() => v.setInput({ throttle: -1, steering: Number.NaN })).toThrow('input')
    w.step()
    expect(v.speed).toBeGreaterThan(0)
  })
})
