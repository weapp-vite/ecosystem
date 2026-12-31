import type { JointOptions3D, RotatingWorldOptions3D } from '../physics'
import { readFileSync } from 'node:fs'
import { brotliDecompressSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { createDenseWorld3D, createJointWorld3D, createRigidWorld3D, createRotatingWorld3D } from '../physics'
import { createPhysicsReplay, importPhysicsReplay } from '../studio/replay'
import { createWasmJointWorld3D } from '../studio/simulation'
import { createWasmDenseWorld3D } from './wasmWorld'

const bytes = readFileSync(new URL('../../native/assets/dense3d-joints.wasm', import.meta.url))
const kernel = new WebAssembly.Module(bytes)
const dt = 1 / 120
const origin = [0, 0, 0] as const
const link = { type: 'distance', length: 2 } as const
const sphere = { position: origin, radius: 0.1 } as const

function world(options: RotatingWorldOptions3D = {}) {
  return createWasmJointWorld3D(new WebAssembly.Instance(kernel), { step: dt, maxSteps: 128, ...options })
}

it.each([
  ['平动', () => createRigidWorld3D({ iterations: 1 })],
  ['旋转', () => createRotatingWorld3D({ iterations: 1 })],
  ['稠密', () => createDenseWorld3D({ cellSize: 1.35, iterations: 1 })],
  ['关节 WASM', () => world({ step: 1 / 60, iterations: 1 })],
  ...['dense3d', 'dense3d-large'].map((name) => {
    const module = new WebAssembly.Module(readFileSync(new URL(`../../native/assets/${name}.wasm`, import.meta.url)))
    return [name, () => createWasmDenseWorld3D(new WebAssembly.Instance(module), { iterations: 1 })] as const
  }),
] as const)('%s 保留平方下溢时的真实法线且下一步仍能使用', (_, create) => {
  for (const side of [-1, 1]) {
    const plane = create()
    plane.add({ position: origin, halfSize: [1e-202, 1, 1], mass: 0 })
    const ball = plane.add({ position: [side * 2e-201, 0, 0], radius: 1 })
    plane.advance(1 / 60)
    expect([...ball.position]).toEqual([side, 0, 0])
    expect([...ball.velocity]).toEqual([0, 0, 0])
    plane.advance(1 / 60)
    expect([...ball.position]).toEqual([side, 0, 0])

    const pair = create()
    pair.add({ position: origin, radius: 1, mass: 0 })
    const other = pair.add({ position: [0, side * 3e-200, 4e-200], radius: 1 })
    pair.advance(1 / 60)
    expect(other.position[0]).toBe(0)
    expect(other.position[1]).toBeCloseTo(side * 1.2, 12)
    expect(other.position[2]).toBeCloseTo(1.6, 12)

    // 先添加动态体，覆盖另一种配对顺序和最小非零对角距离。
    const minimum = create()
    const tiny = minimum.add({ position: [Number.MIN_VALUE, side * Number.MIN_VALUE, 0], radius: 1 })
    minimum.add({ position: origin, radius: 1, mass: 0 })
    minimum.advance(1 / 60)
    expect(tiny.position[0]).toBeCloseTo(Math.SQRT2, 12)
    expect(tiny.position[1]).toBeCloseTo(side * Math.SQRT2, 12)
    expect(tiny.position[2]).toBe(0)
  }
})

it('reflects at the decimal sweep endpoint after removing a body from the joint world', () => {
  const w = world()
  const spare = w.add(sphere)
  const ball = w.add({ position: origin, velocity: [0, 0, 12], radius: 0.5, restitution: 1 })
  w.add({ position: [0, 0, 1.1], radius: 0.5, mass: 0, restitution: 1 })
  w.remove(spare)
  w.advance(dt)
  expect(ball.velocity[2]).toBe(-12)
  expect(w.stats.contacts).toBe(1)
})

it('restores a constrained body across impulses, a fresh WASM instance and replay exit', () => {
  function setup() {
    const engine = world({ gravity: [0, -12, 0] })
    const pin = engine.add({ ...sphere, mass: 0 })
    const bob = engine.add({ ...sphere, position: [0, -2, 0] })
    engine.addJoint(pin, bob, link)
    return {
      pose: () => [...bob.position, ...bob.velocity],
      config: {
        scene: 'pendulum/120/v1',
        memory: bob.position.buffer,
        keyInterval: 5,
        validate: (n: unknown) => n === 1 || n === -1,
        step(impulse?: number) {
          if (impulse) {
            engine.impulse(bob, [impulse, 0, 0])
          }
          engine.advance(dt)
        },
      },
    }
  }
  const original = setup()
  const tape = createPhysicsReplay(original.config)
  const frames = [original.pose()]
  for (let i = 0; i < 26; i++) {
    tape.step(i === 1 ? 1 : i === 17 ? -1 : undefined)
    frames.push(original.pose())
  }
  expect(frames[16]![0]).toBeGreaterThan(0.1)
  tape.finish()
  tape.seek(12)
  const next = setup()
  const copy = importPhysicsReplay(tape.export(), next.config)
  expect(next.pose()).toEqual(frames[12])
  for (const i of [25, 1, 18, 0, 5, 17]) {
    copy.seek(i)
    expect(next.pose()).toEqual(frames[i])
    expect(original.pose()).toEqual(frames[12])
  }
  copy.leave()
  expect(next.pose()).toEqual(frames[26])
  tape.leave('start')
  expect(original.pose()).toEqual(frames[0])
})

it('loads the same standalone kernel compressed or raw and rejects accidental reuse', () => {
  const br = readFileSync(new URL('../../native/assets/dense3d-joints.wasm.br', import.meta.url))
  expect(brotliDecompressSync(br).equals(bytes)).toBe(true)
  expect(WebAssembly.Module.imports(kernel)).toEqual([])
  const instance = new WebAssembly.Instance(kernel)
  const memory = instance.exports.memory as WebAssembly.Memory
  expect(memory.buffer.byteLength).toBeLessThanOrEqual(4 * 1024 * 1024)
  expect(() => createWasmJointWorld3D(instance, { sleep: { speed: -1 } })).toThrow(RangeError)
  const w = createWasmJointWorld3D(instance)
  const a = w.add(sphere)
  expect(() => createWasmDenseWorld3D(instance)).toThrow(RangeError)
  expect(() => createWasmJointWorld3D(instance)).toThrow(/reused/)
  w.impulse(a, [1, 0, 0])
  w.advance(1 / 60)
  expect(a.position[0]).toBeCloseTo(1 / 60, 12)
})

it('matches the rotating world on an asymmetric arm with reversed hinge axes and local anchors', () => {
  const options = { gravity: [0, -9.8, 0], step: dt, iterations: 12 } as const
  const js = createJointWorld3D(options)
  const native = world(options)
  const pin = { ...sphere, mass: 0, position: [3, 1, 0], rotation: [0, 0, Math.PI / 2] } as const
  const arm = { position: [4, 2, 0], halfSize: [1, 0.1, 0.1], angularVelocity: [1, 0.5, 0] } as const
  const hinge = { type: 'hinge', anchorA: [1, 0, 0], anchorB: [-1, 0, 0], axisB: [0, 0, -4] } as const
  const a = js.add(pin)
  const b = js.add(arm)
  js.addJoint(a, b, hinge)
  const p = native.add(pin)
  const q = native.add(arm)
  native.addJoint(p, q, hinge)
  for (let i = 0; i < 60; i++) {
    js.advance(dt)
  }
  native.advance(60 * dt)
  expect(q.position[1]).toBeLessThan(1.6)
  for (const field of ['velocity', 'position', 'rotation', 'angularMomentum', 'angularVelocity'] as const) {
    q[field].forEach((v, i) => expect(v).toBeCloseTo(b[field][i]!, 8))
  }
})

it.each([
  [link, origin],
  [link, [0, 1e-200, 0]],
  [{ type: 'distance', length: 1e200 }, [0, 1e200, 0]],
  [{ type: 'spring', length: 2, stiffness: 36, damping: 0 }, [0, -3e-160, 4e-160]],
  [{ type: 'spring', length: 2, stiffness: 36, damping: 0 }, [0, 0, -1e200]],
  [{ type: 'rope', length: 5e-201 }, [0, -1e-200, 0]],
  [{ type: 'rope', length: 5e199 }, [0, 0, 1e200]],
] as const)('径向关节 %j 在锚点间距 %j 下与 TS 世界的投影和冲量一致', (joint, position) => {
  const options = { step: dt, iterations: 1 }
  const js = createJointWorld3D(options)
  const native = world(options)
  const anchor = { ...sphere, mass: 0 }
  const body = { ...sphere, position }
  const a = js.add(anchor)
  const b = js.add(body)
  const p = native.add(anchor)
  const q = native.add(body)
  js.addJoint(a, b, joint)
  native.addJoint(p, q, joint)
  js.advance(dt)
  native.advance(dt)
  for (const field of ['position', 'velocity'] as const) {
    q[field].forEach((value, i) => {
      const expected = b[field][i]!
      // 绝对误差会掩盖微小绳长下未生效的投影。
      expect(Math.abs(value - expected)).toBeLessThanOrEqual(Math.abs(expected) * 1e-12)
    })
  }
})

it('shares correction by inverse mass, then releases a removed link', () => {
  const w = world()
  const a = w.add({ ...sphere, mass: 3 })
  const b = w.add({ ...sphere, position: [4, 0, 0], velocity: [4, 0, 0] })
  const joint = w.addJoint(a, b, link)
  w.advance(dt)
  expect(a.position[0]).toBeCloseTo(0.5 + dt, 10)
  expect(b.position[0]).toBeCloseTo(2.5 + dt, 10)
  expect(a.velocity[0]).toBeCloseTo(1)
  expect(b.velocity[0]).toBeCloseTo(1)
  expect(world().removeJoint(joint)).toBe(false)
  expect(w.removeJoint(joint)).toBe(true)
  w.impulse(a, [-3, 0, 0])
  w.advance(60 * dt)
  expect(b.position[0]! - a.position[0]!).toBeCloseTo(2.5)
})

it('integrates spring damping once per step, including zero-length transverse motion', () => {
  function spring(iterations: number, damping: number) {
    const w = world({ iterations })
    const pin = w.add({ ...sphere, mass: 0 })
    const b = w.add({ ...sphere, position: [3, 0, 0] })
    w.addJoint(pin, b, { type: 'spring', length: 2, stiffness: 36, damping })
    w.advance(24 * dt)
    const x = b.position[0]!
    w.advance(108 * dt)
    w.advance(108 * dt)
    return [x, Math.hypot(b.position[0]! - 2, b.velocity[0]! / 6)] as const
  }
  const damped = spring(1, 5)
  expect(damped[0]).toBeGreaterThan(2.2)
  expect(damped[0]).toBeLessThan(2.9)
  expect(damped[1]).toBeLessThan(0.08)
  expect(spring(16, 5)).toEqual(damped)
  expect(spring(8, 0)[1]).toBeGreaterThan(0.5)
  const w = world()
  const a = w.add({ ...sphere, mass: 0 })
  const b = w.add({ ...sphere, position: [0, -2 * dt, 0], velocity: [0, 2, 0] })
  w.addJoint(a, b, { type: 'spring', length: 0, stiffness: 0, damping: 120 })
  w.advance(dt)
  expect(b.velocity[1]).toBeCloseTo(1)
})

it('lets rope go slack and keeps collision filtering until the last reversed binding is gone', () => {
  const w = world()
  const a = w.add({ ...sphere, mass: 0 })
  const b = w.add({ ...sphere, position: [0.1, 0, 0] })
  const rope = { type: 'rope', length: 2 } as const
  const one = w.addJoint(a, b, rope)
  const two = w.addJoint(b, a, rope)
  expect(w.intersects(a, b)).toBe(true)
  w.removeJoint(one)
  w.advance(dt)
  expect(b.position[0]).toBe(0.1)
  w.removeJoint(two)
  w.addJoint(a, b, { ...rope, collideConnected: true })
  w.advance(dt)
  expect(b.position[0]).toBeCloseTo(0.2)
  w.setVelocity(b, [4, 0, 0])
  w.advance(24 * dt)
  expect(b.position[0]).toBeCloseTo(1)
  w.advance(60 * dt)
  expect(b.position[0]).toBeCloseTo(2)
  expect(b.velocity[0]).toBe(0)
  w.setVelocity(b, [-1, 0, 0])
  w.advance(30 * dt)
  expect(b.position[0]).toBeCloseTo(1.75)
})

it('wakes a chain immediately but not across a slack rope or shared pivot, and releases removed anchors', () => {
  const w = world({ sleep: { delay: 0.04 }, gravity: [0, -9, 0] })
  const pin = w.add({ ...sphere, mass: 0 })
  const a = w.add({ ...sphere, position: [0, -2, 0] })
  const b = w.add({ ...sphere, position: [0, -4, 0] })
  const c = w.add({ ...sphere, position: [0, -6, 0] })
  w.addJoint(pin, a, link)
  w.addJoint(a, b, link)
  w.addJoint(pin, c, { type: 'distance', length: 6 })
  w.addJoint(b, c, { type: 'rope', length: 3 })
  w.advance(20 * dt)
  expect([pin.sleeping, a.sleeping, b.sleeping, c.sleeping]).toEqual([false, true, true, true])
  w.impulse(pin, [2, 0, 0])
  expect(a.sleeping).toBe(true)
  w.impulse(b, [1, 0, 0])
  expect([a.sleeping, b.sleeping, c.sleeping]).toEqual([false, false, true])
  w.move(pin, [0, 1, 0])
  expect(c.sleeping).toBe(false)
  w.advance(10 * dt)
  expect(c.position[1]).toBeCloseTo(-5)
  w.remove(pin)
  expect(w.jointCount).toBe(2)
  w.advance(20 * dt)
  expect(c.position[1]).toBeLessThan(-5.05)
  const replacement = w.add({ ...sphere, position: [20, 0, 0] })
  expect(() => w.wake(pin)).toThrow(/belong/)
  w.advance(dt)
  expect(replacement.position[1]).toBeLessThan(0)
})

it('sleeps on a bouncy floor, wakes on impact and keeps unsupported bodies awake under gravity', () => {
  const w = world({ gravity: [0, -9, 0], sleep: { delay: 0.03 } })
  const floor = w.add({ position: [0, -1, 0], halfSize: [10, 1, 1], mass: 0, restitution: 1 })
  const ball = { radius: 1, restitution: 1 }
  const a = w.add({ ...ball, position: [0, 1, 0] })
  const b = w.add({ ...ball, position: [4, 1, 0] })
  w.advance(10 * dt)
  expect(a.sleeping && b.sleeping).toBe(true)
  w.add({ ...ball, position: [0, 3.01, 0], velocity: [0, -3, 0] })
  w.advance(dt)
  expect(w.stats.contacts).toBeGreaterThan(0)
  expect(a.sleeping).toBe(false)
  expect(b.sleeping).toBe(true)
  w.move(floor, [0, -10, 0])
  expect(b.sleeping).toBe(false)
  const falling = world({ gravity: [0, -0.01, 0], sleep: { delay: 0 } })
  const free = falling.add(sphere)
  falling.advance(50 * dt)
  expect(free.position[1]).toBeLessThan(-0.0005)
  expect(free.sleeping).toBe(false)
})

it('rejects invalid endpoints and parameters without partial registration, and applies eccentric impulses', () => {
  const w = world()
  const a = w.add({ ...sphere, mass: 0 })
  const b = w.add(sphere)
  const foreign = world().add(sphere)
  expect(() => w.addJoint(a, w.add({ ...sphere, mass: 0 }), link)).toThrow()
  expect(() => w.addJoint(a, foreign, link)).toThrow()
  expect(() => w.addJoint(b, b, link)).toThrow()
  const invalid: JointOptions3D[] = [
    { type: 'hinge', axisB: origin },
    { type: 'rope', length: -1 },
    { type: 'spring', length: 0, stiffness: Number.NaN, damping: 1 },
    { ...link, anchorA: [0, Infinity, 0] },
  ]
  for (const input of invalid) {
    expect(() => w.addJoint(a, b, input)).toThrow()
  }
  expect(w.jointCount).toBe(0)
  w.setAngularVelocity(b, [0, 0, 3])
  w.setRotation(b, [0, Math.PI / 2, 0])
  w.impulse(b, [0, 1, 0], [1, 0, 0])
  expect(b.angularMomentum[2]).toBeCloseTo(1.012)
  w.clear()
  expect(() => w.move(b, origin)).toThrow(/belong/)
})
