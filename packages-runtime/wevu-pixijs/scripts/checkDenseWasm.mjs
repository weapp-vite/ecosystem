import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { brotliDecompressSync } from 'node:zlib'
import { createDenseWorld3D } from '@wevu/pixijs/physics'
import { createWasmDenseWorld3D } from '@wevu/pixijs/physics-wasm'
import { denseScene } from './dense3D.mjs'

const asset = new URL('../native/assets/dense3d.wasm', import.meta.url)
const bytes = readFileSync(asset)
assert.deepEqual(brotliDecompressSync(readFileSync(new URL(`${asset.href}.br`))), bytes)
const kernel = new WebAssembly.Module(bytes)
assert.deepEqual(WebAssembly.Module.imports(kernel), [])
const instance = new WebAssembly.Instance(kernel)
const scene = denseScene(2000, options => createWasmDenseWorld3D(instance, options))
const baseline = denseScene(2000, options => createDenseWorld3D({ ...options, cellSize: 1.35 }))
scene.world.start()
assert.throws(() => createWasmDenseWorld3D(instance), /reused/)
assert.throws(() => scene.world.add({ position: [0, 0, 0], radius: 1 }), /fixed/)
for (let i = 0; i < 120; i++) {
  scene.world.advance(1 / 60)
  assert.equal(scene.world.stats.steps, 1)
  if (i < 10) {
    baseline.world.advance(1 / 60)
    assert.equal(scene.world.stats.contacts, baseline.world.stats.contacts)
    for (let j = 0; j < scene.bodies.length; j++) {
      for (const field of ['position', 'velocity', 'angularVelocity']) {
        const expected = baseline.bodies[j][field]
        assert.ok(scene.bodies[j][field].every((x, k) => Math.abs(x - expected[k]) < 1e-8))
      }
    }
  }
  for (const body of scene.bodies) {
    assert.ok(body.position.every((x, k) => x > 0 && x < scene.bounds[k]))
    assert.ok(body.velocity.every(Number.isFinite) && body.angularVelocity.every(Number.isFinite))
  }
}

// 大场景仍包含六面静态墙；覆盖超过旧容量的末尾槽位与非整字边界。
const large = new WebAssembly.Module(brotliDecompressSync(readFileSync(new URL('dense3d-large.wasm.br', asset))))
// 计时只增加阶段边界，不改变多轮接触、批次末尾可见快照或固定时钟的余量。
function measuredScene() {
  const { world } = denseScene(200, options => createWasmDenseWorld3D(new WebAssembly.Instance(large), { ...options, maxSteps: 33 }))
  const stream = world.instanceStream(6, 'pose')
  world.setDynamics(-4, 0.83, 0.13)
  world.setCounterflow(1, 2, -3)
  return { world, stream, hits: world.contactCounts(true), points: world.contactPoints(true) }
}
const measured = measuredScene()
const normal = measuredScene()
const timing = { integrate: 0, solve: 0, pack: 0 }
for (const seconds of [1 / 120, 1 / 120, 3 / 60, 33 / 60, 1 / 60]) {
  assert.equal(measured.world.advance(seconds, timing), normal.world.advance(seconds))
  assert.deepEqual(measured.world.stats, normal.world.stats)
  assert.deepEqual(measured.stream, normal.stream)
  assert.deepEqual(measured.hits, normal.hits)
  assert.deepEqual(measured.points, normal.points)
}
Object.assign(timing, { integrate: 10, solve: 20, pack: 30 })
measured.world.advance(0, timing)
assert.deepEqual(timing, { integrate: 0, solve: 0, pack: 0 })
assert.throws(() => scene.world.advance(1 / 60, timing), /large dense kernel/)
for (const count of [5000, 10000]) {
  const vm = new WebAssembly.Instance(large)
  const { bodies, world, bounds } = denseScene(count, options => createWasmDenseWorld3D(vm, options))
  const last = bodies.at(-1)
  const before = last.position.slice()
  const stream = world.instanceStream(world.size - count)
  assert.equal(world.contactPoints(true), undefined)
  const hits = world.contactCounts(true)
  assert.equal(stream.length, count * 16)
  assert.throws(() => world.instanceStream(0), /stream/)
  world.advance(1 / 60)
  for (const index of [0, 1, count - 1]) {
    const body = bodies[index]
    const base = index * 16
    assert.equal(stream[base + 15], body.radius ? 1 : 0)
    for (let k = 0; k < 3; k++) {
      const v = body.axes[k]
      assert.equal(stream[base + 4 * k + 3], Math.fround(body.position[k]))
      assert.equal(stream[base + 12 + k], Math.fround(-0.42 * v[0] + 0.8 * v[1] + 0.42 * v[2]))
      for (let j = 0; j < 3; j++) {
        assert.equal(stream[base + 4 * k + j], Math.fround(v[j] * body.halfSize[k]))
      }
    }
  }
  assert.equal(world.size, count + 6)
  assert.ok(world.stats.contacts > 0 && world.stats.candidatePairs >= world.stats.contacts)
  assert.equal(hits.reduce((n, c) => n + c, 0), 2 * world.stats.contacts)
  assert.notDeepEqual(last.position, before)
  for (const body of bodies) {
    assert.ok(body.position.every((x, k) => x > 0 && x < bounds[k]))
  }
}

// 链尾冲量经固定球反射，需跨 64 位字并在反向轮次继续传播。
// 大坐标下有正穿透但位置修正会被舍入，此时不能跳过纯速度响应。
for (const module of [kernel, large]) {
  for (const sign of [-1, 1]) {
    for (const offset of [0, 2 ** 36]) {
      const world = createWasmDenseWorld3D(new WebAssembly.Instance(module), { iterations: 8 })
      for (let i = 0; i < 62; i++) {
        world.add({ radius: 0.1, position: [offset - 4 - i, 3, 0], mass: 0 })
      }
      const chain = Array.from({ length: 5 }, (_, i) => world.add({
        position: [offset + sign * (i * 0.5 + (i === 4 ? 0.25 : 0)), 0, 0],
        radius: offset ? 0.25000001 : 0.25,
        mass: i ? 1 : 0,
        friction: 0,
        restitution: 1,
        velocity: [i === 4 ? -15 * sign : 0, 0, 0],
      }))
      world.advance(1 / 60)
      assert.equal(world.stats.contacts, 4)
      assert.equal(chain[0].position[0], offset)
      assert.equal(chain[4].velocity[0], 15 * sign)
      for (const body of chain.slice(0, 4)) {
        assert.ok(Math.abs(body.velocity[0]) < 1e-12)
      }
    }
  }
}

// 0.1 + 0.5 < 1.1 - 0.5，主轴不能在窄相判定相切之前就截断。
for (const module of [kernel, large]) {
  for (const gap of [0, 1e-8]) {
    const world = createWasmDenseWorld3D(new WebAssembly.Instance(module))
    const ball = world.add({ position: [0, 0, 0], radius: 0.5, velocity: [6, 0, 0], restitution: 1 })
    world.add({ position: [1.1 + gap, 0, 0], radius: 0.5, mass: 0, restitution: 1 })
    world.advance(1 / 60)
    assert.equal(world.stats.contacts, gap ? 0 : 1)
    assert.equal(ball.velocity[0], gap ? 6 : -6)
  }
}

// 静态墙和末尾槽位均参与首轮；四轮修正不重复计入，关闭再开启不得遗留颜色。
const debugWorld = createWasmDenseWorld3D(new WebAssembly.Instance(large))
for (const x of [-1.9, 0, 1.9, 10]) {
  debugWorld.add({ radius: 1, position: [x, 0, 0], mass: x === -1.9 ? 0 : 1 })
}
const degree = debugWorld.contactCounts(true)
debugWorld.advance(1 / 60)
assert.deepEqual([...degree], [1, 2, 1, 0])
debugWorld.contactCounts(false)
debugWorld.advance(1 / 60)
assert.deepEqual([...debugWorld.contactCounts(true)], [0, 0, 0, 0])

// 对齐面保留四个独立接触点，首轮数据不能被位置修正或紧凑位姿流覆盖。
const faces = createWasmDenseWorld3D(new WebAssembly.Instance(large))
faces.add({ position: [0, 0, 0], halfSize: [1, 1, 1], mass: 0 })
faces.add({ position: [1.9, 0, 0], halfSize: [1, 1, 1] })
const facePose = faces.instanceStream(1, 'pose')
const manifold = faces.contactPoints(true)
faces.advance(1 / 60)
assert.equal(manifold[0], 4)
assert.equal(facePose[0], 2)
const corners = new Set()
for (let i = 1; i <= 25; i += 8) {
  const [a, b, x, y, z, nx, ny, nz] = manifold.subarray(i, i + 8)
  assert.ok(Math.abs(x - 0.95) < 1e-6)
  assert.equal(nx, a - b)
  assert.equal(Math.abs(ny) + Math.abs(nz), 0)
  corners.add(`${y},${z}`)
}
assert.deepEqual(corners, new Set(['1,1', '-1,1', '1,-1', '-1,-1']))

// 初始无自旋，偏心碰撞的面心冲量才会产生角速度。首尾两个角点随后依次
// 施加无反弹冲量（6/55、36/275）；跳过末点、调换顺序或复用恢复系数都会改变结果。
for (const module of [kernel, large]) {
  const world = createWasmDenseWorld3D(new WebAssembly.Instance(module), { iterations: 1 })
  const box = { halfSize: [1, 1, 1], restitution: 0.25, friction: 0 }
  world.add({ ...box, position: [0, 0, 0], mass: 0 })
  const moving = world.add({ ...box, position: [2, -1, 0], velocity: [-3, 0, 0] })
  world.advance(1 / 60)
  assert.ok(Math.abs(moving.velocity[0] + 9 / 275) < 1e-12)
  assert.ok(Math.abs(moving.angularVelocity[1] - 9 / 275) < 1e-12)
  assert.ok(Math.abs(moving.angularVelocity[2] + 45 / 22) < 1e-12)
}

// 旋转盒的角顶在另一盒的面上。交换左右后，最浅面分别来自 A、B；
// 同时反转局部轴，调试法线仍须从右指向左，修正量须沿面法线推出动态盒。
for (const side of [-1, 1]) {
  const world = createWasmDenseWorld3D(new WebAssembly.Instance(large))
  const angle = 0.2
  const normal = [Math.cos(angle), Math.sin(angle), 0]
  world.add({ position: [0, 0, 0], rotation: [0, 0, angle + Math.PI / 4], halfSize: [1, 1, 1], mass: 0 })
  const box = world.add({
    position: normal.map(x => side * 2.2 * x),
    rotation: [0, 0, side < 0 ? angle + Math.PI : angle],
    halfSize: [1, 1, 1],
  })
  world.instanceStream(1, 'pose')
  const points = world.contactPoints(true)
  world.advance(1 / 60)
  assert.equal(world.stats.contacts, 1)
  assert.ok(points[0] > 0)
  for (let i = 0; i < points[0]; i++) {
    assert.ok(normal.every((n, k) => Math.abs(points[6 + 8 * i + k] + n) < 1e-7))
  }
  assert.ok(normal.every((n, k) => Math.abs(box.position[k] - side * (1 + Math.SQRT2) * n) < 1e-12))
}

function rebound(friction) {
  const world = createWasmDenseWorld3D(new WebAssembly.Instance(large))
  const floor = world.add({ halfSize: [10, 1, 10], position: [0, -1, 0], mass: 0 })
  const ball = world.add({ radius: 1, position: [0, 1.06, 0], velocity: [3, -3, 0] })
  world.instanceStream(1, 'pose')
  const points = world.contactPoints(true)
  world.advance(1 / 60)
  assert.equal(points[0], 0)
  world.setDynamics(0, 0.5, friction)
  assert.throws(() => world.setDynamics(-12, 1.1, 0), /coefficients/)
  world.advance(1 / 60)
  assert.equal(points[0], 1)
  assert.equal(Math.abs(points[7]), 1)
  assert.equal(ball.velocity[1], 1.5)
  world.setDynamics(-12, 1, 0)
  world.advance(1 / 60)
  assert.equal(points[0], 0)
  assert.equal(ball.velocity[1], 1.3)
  assert.equal(floor.position[1], -1)
  return ball.velocity[0]
}
assert.equal(rebound(0), 3)
assert.ok(rebound(0.5) < 3)

// 球球、球盒都在计算倒数前拒绝分离对，但必须保留容差内的相切。
for (const shape of [{ radius: 1 }, { halfSize: [1, 1, 1] }]) {
  for (const gap of [-1.25, -1, -0.75, 0, 5e-13, 2e-12]) {
    const world = createWasmDenseWorld3D(new WebAssembly.Instance(large))
    world.add({ position: [0, 0, 0], mass: 0, ...shape })
    const ball = world.add({ position: [2 + gap, 0, 0], radius: 1 })
    // 让 Z 成为扫描主轴，X 上的微小间隙才能进入窄相。
    world.add({ position: [0, 0, 12], radius: 1 })
    world.advance(1 / 60)
    assert.equal(world.stats.candidatePairs, 1)
    assert.equal(world.stats.contacts, gap <= 1e-12 ? 1 : 0)
    // 球心在盒内、恰在面上或在面外时，穿透修正都应沿最近面的外法线。
    if (gap < 0) {
      assert.deepEqual([...ball.position], [2, 0, 0])
    }
  }
}

const driven = createWasmDenseWorld3D(new WebAssembly.Instance(large))
const left = driven.add({ position: [-5, 0, 0], radius: 1 })
const right = driven.add({ position: [5, 0, 0], radius: 1 })
const wall = driven.add({ position: [10, 0, 0], halfSize: [1, 1, 1], mass: 0 })
assert.throws(() => driven.setCounterflow(NaN, 0, 0), RangeError)
driven.setCounterflow(12, 0, 0)
driven.advance(2 / 60)
assert.equal(left.velocity[0], 0.4)
assert.equal(right.velocity[0], -0.4)
assert.equal(wall.position[0], 10)
wall.impulse(20, 0, 0)
assert.equal(wall.velocity[0], 0)
assert.throws(() => right.impulse(1, Number.NaN, 0), RangeError)
assert.equal(right.velocity[0], -0.4)
right.impulse(-3, 1, 0)
assert.deepEqual([...right.velocity], [-3.4, 1, 0])
driven.setCounterflow(0, 0, 0)
driven.advance(1 / 60)
assert.equal(left.velocity[0], 0.4)

// 覆盖负坐标、格键回绕、跨 64 位字、三种主轴和非整批追帧。
for (const axis of [0, 1, 2]) {
  const make = (world = createWasmDenseWorld3D(new WebAssembly.Instance(large), { maxSteps: 33 })) => {
    const bodies = Array.from({ length: 67 }, (_, i) => {
      const position = [0, 0, 0]
      position[axis] = (i - 33) * 0.81
      position[(axis + 1) % 3] = 21.6 - (i % 2) * 0.03
      const shape = i % 2 ? { radius: 0.49 } : { halfSize: [0.44, 0.47, 0.42] }
      return world.add({ ...shape, position, angularVelocity: [0.1, -0.2, 0.3] })
    })
    return { world, bodies, stream: world.instanceStream?.(0) }
  }
  const batch = make()
  const single = make()
  const reference = make(createDenseWorld3D({ cellSize: 1.35 }))
  reference.world.advance(1 / 60)
  for (const current of [batch, single]) {
    current.world.advance(1 / 60)
    assert.equal(current.world.stats.contacts, reference.world.stats.contacts)
    for (const [i, body] of current.bodies.entries()) {
      assert.ok(body.position.every((x, k) => Math.abs(x - reference.bodies[i].position[k]) < 1e-8))
    }
  }
  for (const n of [3, 33, 1, 0]) {
    for (const { world } of [batch, single]) {
      world.setCounterflow(n === 3 ? 12 : 0, 0, 0)
    }
    const total = { steps: n, contacts: 0, candidatePairs: 0 }
    for (let i = 0; i < n; i++) {
      single.world.advance(1 / 60)
      total.contacts += single.world.stats.contacts
      total.candidatePairs += single.world.stats.candidatePairs
    }
    batch.world.advance(n / 60)
    assert.deepEqual(batch.world.stats, total)
    assert.deepEqual(batch.stream, single.stream)
    assert.deepEqual(batch.bodies[64].velocity, single.bodies[64].velocity)
  }
}

// 首读时从当前姿态换算，之后即使不再访问 getter，已有引用也跟随每个批次更新。
for (const module of [kernel, large]) {
  const world = createWasmDenseWorld3D(new WebAssembly.Instance(module))
  const place = x => world.add({ position: [x, 0, 0], halfSize: [1, 2, 3], angularVelocity: [1, 2, 3] })
  const early = place(0).rotation
  const late = place(10)
  const flat = world.add({ position: [20, 0, 0], radius: 1, angularVelocity: [0, 0, 3] })
  world.advance(3 / 60)
  const held = late.rotation
  assert.deepEqual(held, early)
  assert.ok(Math.abs(held[1]) > 0.01)
  assert.ok(Math.abs(flat.rotation[2] - 0.15) < 1e-10)
  const prior = held.slice()
  world.advance(2 / 60)
  assert.notDeepEqual(held, prior)
  assert.deepEqual(held, early)
  assert.equal(late.rotation, held)
}

// 近半周旋转分别走三个主分量分支。四元数必须重建原局部基向量，且与矩阵流互斥。
const poses = createWasmDenseWorld3D(new WebAssembly.Instance(large))
const moving = [[0, 0, 0], [Math.PI, 0, 0], [0, Math.PI, 0], [0, 0, Math.PI], [1.1, 2.3, -0.4]].map((rotation, i) =>
  poses.add({ position: [4 * i, 0, 0], halfSize: [0.4, 0.5, 0.6], rotation, angularVelocity: [0.4, 0.8, 1.3] }))
const compact = poses.instanceStream(0, 'pose')
assert.throws(() => poses.instanceStream(0), /stream/)
for (const dt of [0, 1 / 60, 3 / 60]) {
  poses.advance(dt)
  for (const [id, body] of moving.entries()) {
    const [px, py, pz, x, y, z, w] = compact.subarray(7 * id, 7 * (id + 1))
    assert.deepEqual([px, py, pz], Array.from(body.position, Math.fround))
    const axes = [
      [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)],
      [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)],
      [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)],
    ]
    for (const [i, axis] of axes.entries()) {
      assert.ok(axis.every((value, j) => Math.abs(value - body.axes[i][j]) < 3e-7))
    }
  }
}
