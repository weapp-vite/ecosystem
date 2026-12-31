import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createGridRigidWorld2D, rotatingCcd2D } from '@wevu/pixijs/physics'
import { createPhysicsFrameBudget, createPhysicsWasmLoader, createWasmRigidWorld2D } from '@wevu/pixijs/physics-wasm'

const binary = await readFile(new URL('../native/assets/physics.wasm', import.meta.url))
const module = await WebAssembly.compile(binary)
assert.deepEqual(WebAssembly.Module.imports(module), [])
const load = () => WebAssembly.instantiate(module)
const dt = 1 / 60
const fields = ['x', 'y', 'vx', 'vy', 'angle', 'angularVelocity']
const circle = { shape: 'circle', radius: 1, x: 0, y: 0 }

async function native(options = {}) {
  const world = await createWasmRigidWorld2D({ cellSize: 9, load, ...options, fallback: false })
  assert.equal(world.backend, 'wasm')
  assert.ok(world.memoryBytes > 0)
  return world
}

async function checkLoaderFallback() {
  const offline = new Error('offline')
  const missing = new Error('missing asset')
  const fail = () => Promise.reject(offline)
  const unavailable = createPhysicsWasmLoader(fail, () => {
    throw missing
  })
  await assert.rejects(createPhysicsWasmLoader(fail), error => error === offline)
  await assert.rejects(native({ load: unavailable }), (error) => {
    assert.equal(error.errors[0], offline)
    assert.equal(error.errors[1], missing)
    return true
  })
  const fallback = await createWasmRigidWorld2D({ load: unavailable })
  assert.equal(fallback.backend, 'ts')
  assert.match(fallback.fallbackReason, /offline.*missing asset/)

  const calls = []
  const recover = createPhysicsWasmLoader(() => {
    calls.push('primary')
    return calls.length === 1 ? fail() : load()
  }, () => {
    calls.push('secondary')
    return load()
  })
  await native({ load: recover })
  await native({ load: recover })
  assert.deepEqual(calls, ['primary', 'secondary', 'primary'])

  const stall = () => new Promise(() => {})
  const instance = await load()
  await native({ load: createPhysicsWasmLoader(stall, async () => ({ instance }), 5) })
  await assert.rejects(createPhysicsWasmLoader(stall, stall, 5), /timed out after 5ms.*timed out after 5ms/)
  assert.throws(() => createPhysicsWasmLoader(load, undefined, 0), RangeError)
}

async function checkLoader() {
  const instance = await load()
  const world = await native({ load: async () => ({ instance }) })
  assert.equal(world.memoryBytes, instance.exports.memory.buffer.byteLength)
  const body = world.add({ ...circle, vx: 60 })
  const sameMemory = async () => ({ exports: { ...instance.exports } })
  await assert.rejects(native({ load: sameMemory }), /fresh physics WASM instance/)
  world.advance(dt)
  assert.equal(body.x, 1)
  world.clear()

  assert.equal(world.raycast(0, 0, 10, 10), undefined)
  const unavailable = async () => {
    throw new Error('offline')
  }
  const incompatible = async () => ({ exports: { ...(await load()).exports, abi: () => 0 } })
  for (const [loader, reason] of [[unavailable, /offline/], [incompatible, /physics WASM ABI/]]) {
    await assert.rejects(native({ load: loader }), reason)
    const fallback = await createWasmRigidWorld2D({ load: loader, gravityY: 90 })
    assert.equal(fallback.backend, 'ts')
    assert.equal(fallback.memoryBytes, 0)
    assert.match(fallback.fallbackReason, reason)
    const falling = fallback.add(circle)
    fallback.advance(dt)
    assert.equal(falling.vy, 90 * dt)
    fallback.clear()
  }
}

function compare(actual, expected, label, keys = fields) {
  let max = 0
  for (const key of keys) {
    const error = Math.abs(actual[key] - expected[key])
    if (!(error <= 1e-8)) {
      assert.fail(`${label} ${key}: wasm=${actual[key]} ts=${expected[key]} error=${error}`)
    }
    max = Math.max(max, error)
  }
  return max
}

function tick(world) {
  world.advance(dt)
  assert.equal(world.stats.steps, 1)
}

async function paired(setup, options = {}, steps = 6) {
  const config = { cellSize: 9, ...options }
  const ts = createGridRigidWorld2D(config)
  const wasm = await native(config)
  const expected = setup(ts)
  const actual = setup(wasm)
  for (let step = 1; step <= steps; step++) {
    tick(ts)
    tick(wasm)
    assert.deepEqual(wasm.stats, ts.stats, `${setup.name} step ${step}`)
    for (let i = 0; i < expected.length; i++) {
      compare(actual[i], expected[i], `${setup.name} step ${step} #${i}`)
    }
  }
  for (const world of [ts, wasm]) {
    world.clear()
  }
}

function rotated(world) {
  const box = world.add({ shape: 'box', width: 23.5, height: 3.25, x: -5, y: 2, mass: 3, friction: 0.4, mask: 0 })
  const ball = world.add({ ...circle, radius: 2.75, y: 6, vy: -20, friction: 0.6, category: 0x80000000 })
  world.setAngle(box, 0.37)
  world.setAngularVelocity(box, 0.75)
  world.impulse(box, 2, 3, { x: -2, y: 4 })
  assert.ok(world.intersects(box, ball))
  tick(world)
  assert.equal(world.stats.contacts, 0)
  world.setFilter(box, { mask: 0x80000000 })
  tick(world)
  assert.equal(world.stats.contacts, 1)
  assert.ok(ball.vy > -20)
  return [box, ball]
}

function sweeps(world) {
  const sensor = world.add({ ...circle, x: 3, sensor: true, mass: 0, category: 2 })
  const wall = world.add({ shape: 'box', width: 0.5, height: 30, x: 10, y: 0, angle: 0.2, mass: 0 })
  assert.equal(world.raycast(0, 0, 30, 0).body, sensor)
  const hit = world.raycast(0, 0, 30, 0, { includeSensors: false })
  assert.equal(hit.body, wall)
  const x = 10 - 0.25 / Math.cos(0.2)
  compare(hit, { x, y: 0, fraction: x / 30, nx: -Math.cos(0.2), ny: -Math.sin(0.2) }, 'ray', ['x', 'y', 'fraction', 'nx', 'ny'])
  assert.equal(world.raycast(0, 0, 30, 0, { mask: 4 }), undefined)
  const bullet = world.add({ ...circle, bullet: true, vx: 1200, restitution: 1, mask: 1 })
  tick(world)
  assert.ok(bullet.x < 10 && bullet.vx < 0, 'CCD must reflect before crossing the wall')
  return [bullet]
}

function constraints(world) {
  const spare = world.add({ ...circle, x: -30 })
  const pivot = world.add({ ...circle, mass: 0 })
  const pin = world.add({ ...circle, x: 5, vy: 8 })
  const tether = world.add({ ...circle, x: -12, vx: -4 })
  const bob = world.add({ ...circle, y: 13 })
  const temporary = world.addJoint(spare, pivot, { type: 'rope', length: 30 })
  world.addJoint(pivot, pin, { type: 'hinge', anchorB: { x: -5, y: 0 } })
  world.addJoint(pivot, tether, { type: 'rope', length: 9 })
  world.addJoint(pivot, bob, { type: 'spring', length: 8, stiffness: 40, damping: 2 })
  assert.ok(world.remove(spare))
  assert.equal(world.removeJoint(temporary), false)
  tick(world)
  assert.ok(tether.x > -12 && bob.vy < 0 && pin.angularVelocity !== 0)
  return [pin, tether, bob]
}

async function lifecycle(create) {
  let sensor, first, second
  const events = []
  const world = await create({
    cellSize: 9,
    sleep: { delay: 2 * dt },
    onContact(phase, a, b) {
      assert.equal(a, sensor)
      events.push([phase, b === first ? 'first' : 'second'])
      if (b === first) {
        assert.ok(world.remove(first))
      }
      else {
        assert.equal(b, second)
      }
    },
  })
  sensor = world.add({ ...circle, radius: 8, sensor: true, mass: 0 })
  first = world.add({ ...circle, x: -4 })
  second = world.add({ ...circle, x: 4 })
  tick(world)
  assert.equal(world.size, 2)
  tick(world)
  world.move(sensor, 40, 0)
  tick(world)
  assert.deepEqual(events.slice(0, 2).sort(), [['begin', 'first'], ['begin', 'second']])
  assert.deepEqual(events.slice(2), [['stay', 'second'], ['end', 'second']])
  tick(world)
  tick(world)
  assert.ok(second.sleeping)
  world.setVelocity(second, 60, 0)
  assert.equal(second.sleeping, false)
  tick(world)
  assert.equal(second.x, 5)
  const bounds = { x: 3, y: -2, width: 4, height: 4 }
  const out = [first, sensor]
  assert.equal(world.query(bounds, out), out)
  assert.equal(out.length, 1)
  assert.equal(out[0], second)
  world.advance(dt / 2)
  world.clear()
  assert.equal(world.size, 0)
  assert.deepEqual(world.query(bounds), [])
  assert.equal(world.remove(second), false)
  assert.throws(() => world.wake(second))
  const fresh = world.add({ ...circle, vx: 60 })
  world.advance(dt / 2)
  assert.equal(fresh.x, 0)
  world.advance(dt / 2)
  assert.equal(fresh.x, 1)
  assert.equal(events.length, 4)
  world.clear()
}

// P4-11 scene.ts 的 wall360 输入；大于 2000 时保持相同尺寸，额外施加密集重叠压力。
function populate(world, count) {
  for (const edge of [-10, 330]) {
    world.add({ shape: 'box', x: edge, y: 160, width: 20, height: 360, mass: 0 })
    world.add({ shape: 'box', x: 160, y: edge, width: 360, height: 20, mass: 0 })
  }
  const columns = Math.ceil(Math.sqrt(count))
  const gap = 320 / columns
  return Array.from({ length: count }, (_, i) => world.add({
    ...(i % 2 ? { shape: 'box', width: 6, height: 6 } : { shape: 'circle', radius: 3 }),
    x: (i % columns + 0.5) * gap,
    y: (Math.floor(i / columns) + 0.5) * gap,
    vx: Math.cos(i * 2.4) * 90,
    vy: Math.sin(i * 2.4) * 90,
    angularVelocity: i % 2 ? 1.8 : -1.8,
    restitution: 1,
  }))
}

function sample(bodies, step, bounded) {
  let energy = 0
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i]
    for (const key of fields) {
      if (!Number.isFinite(b[key])) {
        assert.fail(`${bodies.length} step ${step} #${i} nonfinite ${key}`)
      }
    }
    if (bounded && (b.x < 0 || b.x > 320 || b.y < 0 || b.y > 320)) {
      assert.fail(`${bodies.length} step ${step} #${i} escaped (${b.x}, ${b.y})`)
    }
    // 单位质量，圆盘 I=r²/2，方块 I=(w²+h²)/12。
    const inertia = b.shape === 'circle' ? 4.5 : 6
    energy += (b.vx ** 2 + b.vy ** 2 + inertia * b.angularVelocity ** 2) / 2
  }
  assert.ok(Number.isFinite(energy) && energy > 0)
  return energy
}

async function wall360(count) {
  const config = { gravityY: 90, cellSize: 9 }
  const wasm = await native(config)
  const actual = populate(wasm, count)
  assert.equal(wasm.size, count + 4)
  if (count > 2000) {
    for (let step = 1; step <= 100; step++) {
      tick(wasm)
      sample(actual, step, false)
      assert.ok(wasm.stats.contacts > 0)
    }
    wasm.clear()
    console.log({ count, finiteSteps: 100 })
    return
  }
  const ts = createGridRigidWorld2D(config)
  const expected = populate(ts, count)
  const hits = []
  const reference = []
  let maxError = 0
  let maxEnergyDrift = 0
  for (let step = 1; step <= 100; step++) {
    tick(ts)
    tick(wasm)
    if (step <= 3) {
      assert.deepEqual(wasm.stats, ts.stats, `${count} step ${step}`)
      for (let i = 0; i < count; i++) {
        maxError = Math.max(maxError, compare(actual[i], expected[i], `${count} step ${step} #${i}`))
      }
    }
    const drift = Math.abs(sample(actual, step, true) / sample(expected, step, true) - 1)
    maxEnergyDrift = Math.max(maxEnergyDrift, drift)
    assert.ok(drift <= 0.1, `${count} step ${step} kinetic energy drift ${drift}`)
    hits.push(wasm.stats.contacts)
    reference.push(ts.stats.contacts)
  }
  // 混沌分岔后比较经验分布：排序后一一配对的绝对差，按 TS 接触总量归一化。
  hits.sort((a, b) => a - b)
  reference.sort((a, b) => a - b)
  const total = reference.reduce((sum, n) => sum + n, 0)
  const contactDrift = hits.reduce((sum, n, i) => sum + Math.abs(n - reference[i]), 0) / total
  assert.ok(contactDrift <= 0.1, `${count} contact distribution drift ${contactDrift}`)
  console.log({ count, maxError, maxEnergyDrift, contactDrift, tsContacts: total, wasmContacts: hits.reduce((sum, n) => sum + n, 0) })
  ts.clear()
  wasm.clear()
}

async function overload() {
  const world = await native()
  const body = world.add({ ...circle, vx: 60 })
  const budget = createPhysicsFrameBudget(dt, 2 * dt)
  for (const elapsed of [5 * dt, dt / 2, dt / 2]) {
    world.advance(budget.take(elapsed))
    assert.equal(world.stats.steps, 1)
  }
  assert.equal(body.x, 3)
  assert.ok(Math.abs(budget.debtSeconds - dt) < 1e-12)
  assert.ok(Math.abs(budget.droppedSeconds - 2 * dt) < 1e-12)
  assert.equal(budget.take(Number.NaN), 0)
  budget.reset()
  assert.equal(budget.debtSeconds + budget.droppedSeconds, 0)
  assert.throws(() => createPhysicsFrameBudget(0))
  assert.throws(() => createPhysicsFrameBudget(dt, -1))
}

async function gravityContacts() {
  const solver = 'sequential'
  for (const sign of [-1, 1]) {
    const world = await native({ solver, gravityX: 90 * sign })
    const wall = { shape: 'box', x: sign, y: 0, width: 2, height: 100, mass: 0 }
    const ball = world.add({ ...circle, x: -sign * 1.5, vx: 60 * sign, vy: 4, restitution: 1, angularVelocity: 2 })
    world.add(wall)
    tick(world)
    assert.ok(ball.vx * sign < 0)
    assert.equal(ball.vy, 4)
    assert.equal(ball.angularVelocity, 2)
    assert.ok(Math.abs(ball.vx ** 2 - 180 * sign * ball.x - 3870) < 1e-7)
    world.clear()
    world.add(wall)
    const resting = world.add({ ...circle, x: -sign })
    for (let i = 0; i < 120; i++) {
      tick(world)
      assert.ok(Math.abs(resting.x + sign) < 1e-8 && resting.vx === 0)
    }
  }
  const damped = await native({ solver, gravityY: 90, bounceThreshold: 10 })
  damped.add({ shape: 'box', x: 0, y: 1, width: 20, height: 2, mass: 0 })
  const ball = damped.add({ ...circle, y: -1, restitution: 1 })
  tick(damped)
  assert.equal(ball.vy, 0)
}

await gravityContacts()
async function sequentialContacts() {
  const solver = 'sequential'
  const w = await native({ solver, gravityY: 90 })
  w.add({ shape: 'box', x: 0, y: 1, width: 100, height: 2, mass: 0 })
  const stack = Array.from({ length: 5 }, (_, i) => w.add({ shape: 'box', x: 0, y: -1 - 2 * i, width: 2, height: 2, friction: 0.6 }))
  for (let i = 0; i < 360; i++) {
    tick(w)
    assert.equal(w.sequentialSteps, 1)
    for (const [j, b] of stack.entries()) {
      const gap = (j ? stack[j - 1].y - 2 : -1) - b.y
      assert.ok(gap >= -0.12 && gap < 0.05, `stack gap ${gap}`)
    }
  }
  assert.ok(stack.every(b => Math.abs(b.vy) < 3 && Math.abs(b.x) < 1e-8))
  const scene = await native({ solver })
  // 先被左侧物体推出，再撞上首轮还未接触的右墙。
  scene.add({ ...circle, x: -1, mass: 0 })
  const squeezed = scene.add({ ...circle, vx: 1 })
  scene.add({ ...circle, x: 2.8, mass: 0 })
  tick(scene)
  assert.ok(squeezed.x <= 0.800001 && squeezed.x > 0.7 && squeezed.vx <= 0)
  scene.clear()
  const balls = [-2, 0, 2].map(x => scene.add({ ...circle, x, vx: x === -2 ? 60 : 0, restitution: 1 }))
  tick(scene)
  assert.equal(scene.sequentialSteps, 1)
  assert.ok(Math.abs(balls[2].vx - 60) < 1e-8)
  assert.ok(Math.abs(balls.reduce((sum, b) => sum + b.vx ** 2, 0) - 3600) < 1e-7)
  scene.clear()
  scene.add({ shape: 'box', x: 0, y: 1, width: 40, height: 2, mass: 0, friction: 0.5 })
  const sliding = scene.add({ ...circle, y: -1, vx: 10, vy: 6, friction: 0.5 })
  tick(scene)
  assert.ok(sliding.vx >= 7 - 1e-9 && sliding.vx < 10 && sliding.angularVelocity !== 0)
  scene.clear()
  const bullet = sweeps(scene)[0]
  assert.equal(scene.sequentialSteps, 0)
  assert.ok(bullet.vx < 0)
  scene.clear()
  constraints(scene)
  assert.equal(scene.sequentialSteps, 0)
  await lifecycle(options => native({ ...options, solver }))
  // 102 个完全重合的圆产生 5151 对，超过表容量时应从未写入冲量的状态重走基线。
  const classic = await native()
  scene.clear()
  const dense = [scene, classic].map((world) => {
    const list = Array.from({ length: 102 }, () => world.add(circle))
    tick(world)
    return list.map(b => [b.x, b.y, b.vx, b.vy])
  })
  assert.equal(scene.sequentialSteps, 0)
  assert.deepEqual(dense[0], dense[1])
}

await sequentialContacts()
await overload()
await checkLoader()
await checkLoaderFallback()
await paired(rotated)
await paired(sweeps)
await paired(constraints)
await lifecycle(createGridRigidWorld2D)
await lifecycle(native)
for (const count of [500, 1000, 1500, 2000, 3000, 5000]) {
  await wall360(count)
}

{
  let loads = 0
  const settings = { rotatingCcd: rotatingCcd2D, load: () => {
    loads++
    return load()
  } }
  await assert.rejects(createWasmRigidWorld2D({ ...settings, fallback: false }), /Rotating CCD/)
  const world = await createWasmRigidWorld2D(settings)
  assert.equal(world.backend, 'ts')
  assert.equal(loads, 0)
  const bar = world.add({ shape: 'box', width: 10, height: 0.2, x: 0, y: 0, angularVelocity: 60 * Math.PI, bullet: true, restitution: 1 })
  world.add({ shape: 'circle', x: 0, y: 4, radius: 0.25, mass: 0 })
  world.advance(dt)
  assert.ok(bar.angularVelocity < 59 * Math.PI)
}
