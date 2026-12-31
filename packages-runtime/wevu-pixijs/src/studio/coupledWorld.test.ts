import { expect, it } from 'vitest'
import { createCoupledWorld3D } from './simulation'

const dt = 1 / 60
const zero = [0, 0, 0] as const
const drop = { radius: 0.1, smoothingRadius: 1, damping: 0 }

it('exchanges momentum and restitution at the centre of a sleeping sphere with no other awake body', () => {
  const w = createCoupledWorld3D({ sleep: { delay: dt } })
  const b = w.add({ position: zero, radius: 0.5, mass: 2, restitution: 1 })
  const f = w.addFluid({ ...drop, positions: [[-0.64, 0, 0]], restitution: 1 })
  w.advance(dt)
  expect(b.sleeping).toBe(true)
  f.impulse([3, 0, 0])
  w.advance(dt)
  expect(b.sleeping).toBe(false)
  expect(b.velocity[0]).toBeCloseTo(2, 10)
  expect(f.velocities[0]![0]).toBeCloseTo(-1, 10)
  expect(b.angularVelocity).toEqual(zero)
  expect(b.position[0] - f.positions[0]![0]).toBeCloseTo(0.6, 10)
  expect(w.particleStats.contacts).toBe(1)
})

it('applies the opposite off-centre impulse to a rotated box with the correct world inertia and moment arm', () => {
  const w = createCoupledWorld3D()
  const b = w.add({ position: zero, halfSize: [0.3, 0.5, 0.4], rotation: [0, 0, Math.PI / 4], mass: 2 })
  const c = Math.SQRT1_2
  const f = w.addFluid({ ...drop, positions: [[-0.69 * c, -0.19 * c, 0]] })
  f.impulse([3 * c, 3 * c, 0])
  w.advance(dt)
  const j = 3 / (1 + 0.5 + 0.25 ** 2 / b.inertia[2])
  expect(b.angularMomentum[2]).toBeCloseTo(-0.25 * j, 10)
  for (const k of [0, 1] as const) {
    expect(b.velocity[k]).toBeCloseTo(0.5 * j * c, 10)
    expect(f.velocities[0]![k] + 2 * b.velocity[k]).toBeCloseTo(3 * c, 10)
  }
})

it('uses the surface speed of a spinning box to drive a stationary free cloth vertex', () => {
  const w = createCoupledWorld3D()
  const b = w.add({ position: zero, halfSize: [0.5, 1, 0.2], angularVelocity: [0, 0, 1] })
  const cloth = w.addCloth({ radius: 0.1, columns: 2, positions: [[-0.6, 0.5, 0], [-2, 0.5, 0], [-0.6, 2, 0], [-2, 2, 0]] })
  w.advance(dt)
  expect(cloth.velocities[0]![0]).toBeLessThan(-0.1)
  expect(b.angularVelocity[2]).toBeLessThan(1)
  expect(cloth.velocities[0]![0] + b.velocity[0]).toBeCloseTo(0, 10)
})

it('filters a rotated static box by its true faces, ejects an interior point and refreshes the fluid field after contact', () => {
  const w = createCoupledWorld3D()
  const b = w.add({ position: zero, halfSize: [2, 0.2, 1], rotation: [0, 0, Math.PI / 4], mass: 0 })
  const c = Math.SQRT1_2
  const f = w.addFluid({ ...drop, stiffness: 0, positions: [[-0.1 * c, 0.1 * c, 0], [-0.7 * c, 0.7 * c, 0]] })
  w.advance(dt)
  expect(w.particleStats).toEqual({ contacts: 1, candidatePairs: 2 })
  expect(f.positions[0]![0]).toBeCloseTo(-0.3 * c, 10)
  expect(f.positions[0]![1]).toBeCloseTo(0.3 * c, 10)
  expect(f.positions[1]).toEqual([-0.7 * c, 0.7 * c, 0])
  expect(f.densities[1]).toBeCloseTo(1 + 0.6 ** 2, 10)
  expect(b.position).toEqual(zero)
})

it('treats pinned points as immovable even with another static collider, and transmits a rebound to a dynamic sphere', () => {
  const w = createCoupledWorld3D()
  const b = w.add({ position: [-0.62, 0, 0], radius: 0.5, velocity: [3, 0, 0], restitution: 1 })
  w.add({ position: [2, 0, 0], radius: 0.3, mass: 0 })
  const cloth = w.addCloth({ radius: 0.1, restitution: 1, columns: 2, positions: [zero, [2, 0, 0], [0, 2, 0], [2, 2, 0]], pinned: [0, 1] })
  cloth.impulse([20, 0, 0], 0)
  w.advance(dt)
  expect(cloth.positions[0]).toEqual(zero)
  expect(cloth.velocities[0]).toEqual(zero)
  expect(cloth.positions[1]).toEqual([2, 0, 0])
  expect(b.velocity[0]).toBeCloseTo(-3, 10)
  expect(b.position[0]).toBeCloseTo(-0.6, 10)
})

it('propagates particle impulses through a sleeping joint in the same substep', () => {
  const w = createCoupledWorld3D({ iterations: 24, sleep: { delay: dt } })
  const a = w.add({ position: zero, radius: 0.5 })
  const b = w.add({ position: [2, 0, 0], radius: 0.5 })
  w.addJoint(a, b, { type: 'distance', length: 2 })
  w.advance(dt)
  expect(a.sleeping && b.sleeping).toBe(true)
  const f = w.addFluid({ ...drop, positions: [[-0.64, 0, 0]] })
  f.impulse([3, 0, 0])
  w.advance(dt)
  for (const v of [a.velocity, b.velocity, f.velocities[0]!]) {
    expect(v[0]).toBeCloseTo(1, 9)
  }
  expect(b.position[0] - a.position[0]).toBeCloseTo(2, 9)
})

it('steps cloth, tetrahedra and fluid on one custom clock, including the fluid travel cap and catch-up limit', () => {
  const w = createCoupledWorld3D({ step: 0.05, maxSteps: 2, gravity: [0, -4, 0] })
  const cloth = w.addCloth({ ...drop, columns: 2, positions: [zero, [1, 0, 0], [0, 0, 1], [1, 0, 1]] })
  const soft = w.addSoftBody({ ...drop, positions: [zero, [1, 0, 0], [0, 0, 1], [0, 1, 0]], tetrahedra: [[0, 1, 2, 3]] })
  const f = w.addFluid({ ...drop, gravity: zero, positions: [zero] })
  f.impulse([50, 0, 0])
  w.advance(0.025)
  expect(f.positions[0]).toEqual(zero)
  w.advance(0.025)
  expect(f.positions[0]![0]).toBeCloseTo(0.4, 10)
  w.advance(1)
  expect(w.stats.steps).toBe(2)
  expect(f.positions[0]![0]).toBeCloseTo(1.2, 10)
  expect(soft.volume).toBeCloseTo(soft.restVolume, 10)
  for (const group of [soft, cloth]) {
    expect(group.positions[0]![1]).toBeCloseTo(-0.06, 10)
  }
})

it('transfers normal and friction impulses between free vertices while a pinned corner reflects a soft body', () => {
  const w = createCoupledWorld3D({ particleCollisions: true })
  const cloth = w.addCloth({
    radius: 0.13,
    friction: 0.16,
    restitution: 0.8,
    columns: 2,
    positions: [zero, [4, 0, 0], [0, 4, 0], [4, 4, 0]],
    pinned: [2],
  })
  const f = w.addFluid({ ...drop, radius: 0.07, friction: 0.25, restitution: 0.5, positions: [[-0.24, -2 * dt, 0]] })
  const soft = w.addSoftBody({
    radius: 0.07,
    damping: 0,
    restitution: 1,
    positions: [[0.24, 4, 0], [1.24, 4, 0], [0.24, 5, 0], [0.24, 4, 1]],
    tetrahedra: [[0, 1, 2, 3]],
  })
  f.impulse([3, 2, 0])
  soft.impulse([-3, 0, 0])
  w.advance(dt)
  // 法向冲量 3 × (1 + 0.5) / 2；切向冲量受几何平均摩擦系数 0.2 限制。
  expect(f.velocities[0]![0]).toBeCloseTo(0.75, 10)
  expect(f.velocities[0]![1]).toBeCloseTo(1.55, 10)
  expect(cloth.velocities[0]![0]).toBeCloseTo(2.25, 10)
  expect(cloth.velocities[0]![1]).toBeCloseTo(0.45, 10)
  expect(f.positions[0]![0]).toBeCloseTo(-0.195, 10)
  expect(cloth.positions[0]![0]).toBeCloseTo(0.005, 10)
  expect(cloth.positions[2]).toEqual([0, 4, 0])
  expect(cloth.velocities[2]).toEqual(zero)
  expect(soft.positions[0]![0]).toBeCloseTo(0.2, 10)
  expect(soft.velocities[0]![0]).toBeCloseTo(2.4, 10)
  expect(soft.volume).toBeCloseTo(0.99 / 6, 10)
  expect(w.particlePairStats.contacts).toBe(2)
  expect(w.particleStats.contacts).toBe(0)
})

it('resolves coincident centres along the incoming direction and replays only attached groups', () => {
  const w = createCoupledWorld3D({ particleCollisions: true })
  const material = { ...drop, restitution: 1 }
  const a = w.addFluid({ ...material, positions: [[0, -3 * dt, 0]] })
  const b = w.addFluid({ ...material, positions: [zero] })
  const point = a.positions[0]!
  for (let replay = 0; replay < 2; replay++) {
    a.impulse([0, 3, 0])
    w.advance(dt)
    expect(point[1]).toBeCloseTo(-0.1, 10)
    expect(b.positions[0]![1]).toBeCloseTo(0.1, 10)
    expect(a.velocities[0]).toEqual(zero)
    expect(b.velocities[0]).toEqual([0, 3, 0])
    expect(w.particlePairStats.contacts).toBe(1)
    w.reset()
    expect(point).toEqual([0, -3 * dt, 0])
    expect(w.particlePairStats.contacts).toBe(0)
  }
  expect(w.removeParticles(b)).toBe(true)
  a.impulse([0, 3, 0])
  w.advance(dt)
  expect(point).toEqual(zero)
  expect(a.velocities[0]).toEqual([0, 3, 0])
  expect(w.particlePairStats.contacts).toBe(0)
  const c = w.addFluid({ ...material, radius: 0.6, positions: [[0, 0.7, 0]] })
  w.advance(dt)
  expect(c.velocities[0]).toEqual([0, 3, 0])
  expect(b.velocities[0]).toEqual(zero)
  w.clear()
  w.advance(dt)
  expect(c.positions[0]![1]).toBeCloseTo(0.725, 10)
  expect(w.particlePairStats.candidatePairs).toBe(0)
})

it('limits contact corrections before refreshing fluid density, without colliding members of the same group', () => {
  const w = createCoupledWorld3D({ particleCollisions: true })
  const f = w.addFluid({
    ...drop,
    positions: [zero, [0.05, 0.16, 0]],
    bounds: { min: [-1, -1, 0], max: [0.05, 1, 0] },
    stiffness: 0,
  })
  w.addCloth({ radius: 0.1, columns: 2, positions: [[-0.1, 0, 0], [2, 0, 0], [-0.1, 2, 0], [2, 2, 0]], pinned: [0] })
  w.advance(dt)
  expect(f.positions[0]).toEqual([0.05, 0, 0])
  expect(f.positions[1]).toEqual([0.05, 0.16, 0])
  expect(f.densities[0]).toBeCloseTo(1 + 0.84 ** 2, 10)
})

it('skips overlapping fixed vertices and separates a resting free vertex without injecting velocity', () => {
  const w = createCoupledWorld3D({ particleCollisions: true })
  const cloth = w.addCloth({ radius: 0.1, columns: 2, positions: [zero, [1, 0, 0], [0, 1, 0], [1, 1, 0]], pinned: [0, 1] })
  const soft = w.addSoftBody({ radius: 0.1, positions: [zero, [1, 0, 0], [0, -1, 0], [0, 0, 1]], tetrahedra: [[0, 1, 2, 3]], pinned: [0] })
  w.advance(dt)
  expect(soft.positions[0]).toEqual(zero)
  expect(cloth.positions[0]).toEqual(zero)
  expect(cloth.positions[1]).toEqual([1, 0, 0])
  const [x, y, z] = soft.positions[1]!
  expect(Math.hypot(x - 1, y, z)).toBeCloseTo(0.2, 10)
  expect(soft.velocities[1]).toEqual(zero)
  expect(w.particlePairStats.contacts).toBe(1)
})

it('iterates across group and rigid contacts in one substep even when all bodies initially sleep', () => {
  const w = createCoupledWorld3D({ particleCollisions: true, iterations: 24, sleep: { delay: dt } })
  const body = w.add({ radius: 0.1, position: zero })
  w.advance(dt)
  expect(body.sleeping).toBe(true)
  const a = w.addFluid({ ...drop, positions: [[-0.44, 0, 0]] })
  const b = w.addFluid({ ...drop, positions: [[-0.2, 0, 0]] })
  a.impulse([3, 0, 0])
  w.advance(dt)
  for (const v of [a.velocities[0]!, b.velocities[0]!, body.velocity]) {
    expect(v[0]).toBeCloseTo(1, 9)
  }
  expect(w.particlePairStats.contacts).toBe(1)
  expect(w.particleStats.contacts).toBe(1)
})

it('prunes distant pairs across negative cell boundaries and keeps inter-group collisions opt-in', () => {
  const material = { ...drop, restitution: 1 }
  const positions = Array.from({ length: 64 }, (_, i) => [(i - 32) * 2, 0, 0] as const)
  for (const options of [{}, { particleCollisions: true }]) {
    const w = createCoupledWorld3D(options)
    const a = w.addFluid({ ...material, positions: positions.map(([x]) => [x - 0.24, 0, 0]) })
    const b = w.addFluid({ ...material, positions })
    a.impulse([3, 0, 0])
    w.advance(dt)
    const hits = options.particleCollisions ? positions.length : 0
    expect(w.particlePairStats).toEqual({ contacts: hits, candidatePairs: hits })
    for (const velocity of b.velocities) {
      expect(velocity[0]).toBeCloseTo(options.particleCollisions ? 3 : 0, 10)
    }
  }
})

it('keeps soft vertices inside bounds when a static sphere displaces them, and detaches groups and bodies safely across resets', () => {
  const w = createCoupledWorld3D()
  const obstacle = w.add({ position: [-0.3, 0, 0], radius: 0.4, mass: 0 })
  const b = w.add({ position: [4, 0, 0], halfSize: [1, 1, 1], angularVelocity: [0, 1, 0], velocity: [1, 0, 0] })
  w.addJoint(b, obstacle, { type: 'rope', length: 10 })
  const soft = w.addSoftBody({ radius: 0.1, positions: [zero, [-1, 0, 0], [0, 1, 0], [0, 0, 1]], tetrahedra: [[0, 1, 2, 3]], bounds: { min: [-2, -2, -2], max: [0.15, 2, 2] } })
  const p = soft.positions[0]!
  w.advance(dt)
  expect(p[0]).toBeCloseTo(0.15, 10)
  expect(soft.volume).toBeGreaterThan(soft.restVolume)
  w.advance(dt / 2)
  w.reset()
  expect(b.position).toEqual([4, 0, 0])
  expect(b.rotation).toEqual(zero)
  expect(b.angularVelocity).toEqual([0, 1, 0])
  expect(w.jointCount).toBe(1)
  expect(p).toEqual(zero)
  expect(w.remove(obstacle)).toBe(true)
  expect(w.jointCount).toBe(0)
  w.advance(dt / 2)
  expect(b.position[0]).toBe(4)
  w.advance(dt / 2)
  expect(p).toEqual(zero)
  expect(createCoupledWorld3D().removeParticles(soft)).toBe(false)
  expect(w.removeParticles(soft)).toBe(true)
  expect(w.removeParticles(soft)).toBe(false)
  soft.impulse([1, 0, 0])
  w.reset()
  w.advance(dt)
  expect(soft.velocities[0]![0]).toBe(1)
  expect(p).toEqual(zero)
  expect(w.size).toBe(1)
  w.clear()
  w.reset()
  expect(w.size).toBe(0)
  expect(() => w.wake(b)).toThrow()
})

it('prunes distant bodies without missing a spanning contact and rejects invalid particle colliders', () => {
  const w = createCoupledWorld3D()
  for (let i = 1; i < 100; i++) {
    w.add({ position: [i * 2, 0, 0], radius: 0.1, mass: 0 })
  }
  w.add({ position: [100, -1, 0], halfSize: [101, 1, 1], mass: 0 })
  expect(() => w.addFluid({ ...drop, radius: 0, positions: [zero] })).toThrow(RangeError)
  expect(() => w.addFluid({ ...drop, friction: -1, positions: [zero] })).toThrow(RangeError)
  const f = w.addFluid({ ...drop, positions: [[199, 0, 0]] })
  w.advance(dt)
  expect(w.particleStats.candidatePairs).toBe(1)
  expect(f.positions[0]![1]).toBeCloseTo(0.1, 10)
})
