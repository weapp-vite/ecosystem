import { describe, expect, it } from 'vitest'
import { rotatingCcd2D } from './rigidRotation'
import { createRigidWorld2D } from './rigidWorld'

const step = 1 / 60
const rotor = { shape: 'box', x: 0, y: 0, width: 10, height: 0.2, angularVelocity: Math.PI / step, restitution: 1, bullet: true } as const
const pin = { shape: 'circle', x: 0, y: 4, radius: 0.25, mass: 0 } as const
const options = { step, rotatingCcd: rotatingCcd2D }

describe('rotating bullet sweeps', () => {
  it.each([true, false])('uses the impact normal and integrates the remaining spin (bar is bullet: %s)', (bullet) => {
    const hits: number[] = []
    const world = createRigidWorld2D({ ...options, onContact: (_, __, b) => hits.push(b.x) })
    const bar = world.add({ ...rotor, bullet })
    world.add({ ...pin, bullet: !bullet })
    world.add({ ...pin, sensor: true, bullet: true, x: -3, y: 3 })
    world.advance(step)
    expect(hits).toEqual([0])
    // 圆心到长轴的距离首次等于半厚度加半径；用该姿态的法线和力臂独立求冲量。
    const angle = Math.acos(0.35 / 4)
    const arm = 4 * Math.sin(angle)
    const inverse = 12 / (10 ** 2 + 0.2 ** 2)
    const impulse = 2 * rotor.angularVelocity * arm / (1 + arm ** 2 * inverse)
    const remaining = step - angle / rotor.angularVelocity
    expect(bar.vx).toBeCloseTo(impulse * Math.sin(angle), 7)
    expect(bar.vy).toBeCloseTo(-impulse * Math.cos(angle), 7)
    expect(bar.angularVelocity).toBeCloseTo(rotor.angularVelocity - impulse * arm * inverse, 7)
    expect(bar.angle).toBeCloseTo(angle + remaining * bar.angularVelocity, 9)
    expect(bar.x).toBeCloseTo(remaining * bar.vx, 9)
  })

  it('uses the impact corner and relative motion of two translating, counter-rotating boxes', () => {
    const world = createRigidWorld2D(options)
    const half = step / 2
    const c = Math.SQRT1_2
    // 半步时长杆转至 45°，小盒转至水平；其右下角接触杆上力臂为 3 的点。
    const wa = Math.PI / 4 / half
    const wb = -Math.PI / 6 / half
    const a = world.add({ ...rotor, angularVelocity: wa, vx: 60, vy: 30, bullet: false })
    const b = world.add({
      shape: 'box',
      width: 0.4,
      height: 0.2,
      bullet: true,
      x: 2.9 * c - 0.2 - 40 * half,
      y: 3.1 * c + 0.1 + 40 * half,
      vx: 100,
      vy: -10,
      angle: Math.PI / 6,
      angularVelocity: wb,
    })
    world.advance(step)
    const inverseA = 12 / (10 ** 2 + 0.2 ** 2)
    const inverseB = 12 / (0.4 ** 2 + 0.2 ** 2)
    const armB = 0.1 * c
    const impulse = 2 * (80 * c + wa * 3 - wb * armB) / (2 + 9 * inverseA + armB ** 2 * inverseB)
    expect(a.vx).toBeCloseTo(60 + impulse * c, 6)
    expect(b.vy).toBeCloseTo(-10 + impulse * c, 6)
    expect(a.angularVelocity).toBeCloseTo(wa - impulse * 3 * inverseA, 6)
    expect(b.angularVelocity).toBeCloseTo(wb + impulse * armB * inverseB, 6)
    expect(b.angle).toBeCloseTo(b.angularVelocity * half, 8)
  })

  it('detects a sub-microsecond sensor crossing once, then ends it without slowing either body', () => {
    const events: string[] = []
    const world = createRigidWorld2D({ ...options, onContact: phase => events.push(phase) })
    const bar = world.add({ ...rotor, height: 0.00001, bullet: false, angularVelocity: rotor.angularVelocity * 13 })
    const sensor = world.add({ ...pin, x: 1, radius: 0.00001, mass: 1, sensor: true, bullet: true, angularVelocity: 30 })
    world.advance(step)
    expect(events).toEqual(['begin'])
    expect(bar.angle).toBeCloseTo(13 * Math.PI)
    expect(sensor.angle).toBeCloseTo(0.5)
    world.setAngularVelocity(bar, 0)
    world.advance(step)
    expect(events).toEqual(['begin', 'end'])
  })

  it('rejects a rounded corner near miss inside both the bounding circle and square padding', () => {
    const events: string[] = []
    const world = createRigidWorld2D({ ...options, onContact: phase => events.push(phase) })
    const bar = world.add({ ...rotor, angularVelocity: rotor.angularVelocity / 4 })
    world.add({ ...pin, x: (5.19 - 0.29) * Math.SQRT1_2, y: (5.19 + 0.29) * Math.SQRT1_2, radius: 0.2 })
    world.advance(step)
    expect(events).toEqual([])
    expect(bar.angle).toBeCloseTo(Math.PI / 4)
    expect(bar.vx).toBe(0)
  })

  it('does not impart a spurious impulse at an isolated corner tangency', () => {
    const events: string[] = []
    const world = createRigidWorld2D({ ...options, onContact: phase => events.push(phase) })
    const bar = world.add(rotor)
    world.add({ ...pin, y: Math.hypot(5, 0.1) + pin.radius })
    world.advance(step)
    expect(events).toEqual([])
    expect(bar.vy).toBe(0)
    expect(bar.angle).toBeCloseTo(Math.PI)
  })

  it('continues a plastic contact without exhausting the step on zero-time impulses', () => {
    const events: string[] = []
    const world = createRigidWorld2D({ ...options, onContact: phase => events.push(phase) })
    const bar = world.add({ ...rotor, restitution: 0 })
    world.add(pin)
    const free = world.add({ ...pin, mass: 1, x: 40, vx: 60 })
    world.advance(step)
    expect(events).toEqual(['begin'])
    expect(bar.angle).toBeGreaterThan(Math.PI / 2)
    expect(bar.angularVelocity).toBeLessThan(rotor.angularVelocity)
    expect(bar.x).toBeGreaterThan(1)
    expect(free.x).toBeCloseTo(41, 9)
  })

  it('resolves initial overlap in the starting pose and allows a zero-time rebound to depart', () => {
    const events: string[] = []
    const world = createRigidWorld2D({ ...options, onContact: phase => events.push(phase) })
    const bar = world.add({ ...rotor, angularVelocity: rotor.angularVelocity / 2 })
    world.add({ ...pin, x: 3, y: 0.34 })
    const free = world.add({ ...pin, mass: 1, x: 40, vx: 60 })
    world.advance(step)
    expect(events).toEqual(['begin'])
    expect(bar.vy).toBeLessThan(0)
    expect(bar.y).toBeCloseTo(-0.01 + bar.vy * step, 8)
    expect(bar.angle).toBeCloseTo(bar.angularVelocity * step, 8)
    expect(free.x).toBeCloseTo(41)
  })
})
