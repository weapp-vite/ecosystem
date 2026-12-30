import type { WasmWorld2D, WasmWorldOptions } from '@wevu/pixijs/physics-wasm'
import { createWasmRigidWorld2D } from '@wevu/pixijs/physics-wasm'

const dt = 1 / 60
const circle = { shape: 'circle', radius: 1, x: 0, y: 0 } as const
const floor = { shape: 'box', x: 0, y: 1, width: 100, height: 2, mass: 0 } as const

function check(ok: boolean, detail: string) {
  if (!ok) {
    throw new Error(`物理场景未通过：${detail}`)
  }
}

function tick(world: WasmWorld2D, expected: 0 | 1, label: string) {
  world.advance(dt)
  if (world.stats.steps !== 1 || world.sequentialSteps !== expected) {
    throw new Error(`${label}：实际步数 ${world.stats.steps}，SI ${world.sequentialSteps}，预期 1 步、SI ${expected}`)
  }
}

/** 以同一组固定步长场景核验原生顺序冲量及逐步回退，加载失败不使用 TS 替代。 */
export async function verifyScenarios(load: WasmWorldOptions['load'], report: (row: string) => void): Promise<void> {
  async function native(options: Partial<WasmWorldOptions> = {}) {
    const world = await createWasmRigidWorld2D({ cellSize: 9, ...options, load, solver: 'sequential', fallback: false })
    check(world.backend === 'wasm' && world.memoryBytes > 0, `后端 ${world.backend}，内存 ${world.memoryBytes}`)
    return world
  }

  function result(ok: boolean, row: string) {
    check(ok, row)
    report(row)
  }

  const gravity = await native({ gravityY: 90 })
  gravity.add(floor)
  const stack = Array.from({ length: 5 }, (_, i) => gravity.add({
    shape: 'box',
    x: 0,
    y: -1 - 2 * i,
    width: 2,
    height: 2,
    friction: 0.6,
  }))
  let penetration = 0
  let separation = 0
  let speed = 0
  let drift = 0
  for (let step = 0; step < 360; step++) {
    tick(gravity, 1, '五箱堆叠')
    let surface = 0
    for (const box of stack) {
      const gap = surface - (box.y + 1)
      surface = box.y - 1
      penetration = Math.max(penetration, -gap)
      separation = Math.max(separation, gap)
      drift = Math.max(drift, Math.abs(box.x))
      if (step >= 300) {
        speed = Math.max(speed, Math.hypot(box.vx, box.vy))
      }
    }
  }
  result(penetration <= 0.12 && separation < 0.05 && drift < 1e-8 && speed < 3, `五箱堆叠 SI 360 步：最大穿透 ${penetration.toFixed(5)}，间隙 ${separation.toFixed(5)}，横漂 ${drift.toExponential(2)}，末 60 步峰速 ${speed.toFixed(4)}`)
  gravity.clear()

  const falling = gravity.add({ ...circle, x: 7, y: -100, vy: -10 })
  for (let i = 0; i < 60; i++) {
    tick(gravity, 1, '自由落体')
  }
  result(Math.abs(falling.y + 65) < 1e-8 && falling.vy === 80, `恒重力 1 秒：位置 ${falling.y.toFixed(6)}，末速度 ${falling.vy}`)
  gravity.clear()
  gravity.add(floor)
  const ball = gravity.add({ ...circle, y: -11, vx: 1, angularVelocity: 3, restitution: 1 })
  let maxDrift = 0
  let bounces = 0
  for (let i = 0; i < 1200; i++) {
    const before = ball.vy
    tick(gravity, 1, '弹性落球')
    if (before > 0 && ball.vy < 0) {
      bounces++
    }
    maxDrift = Math.max(maxDrift, Math.abs((ball.vy ** 2 - 180 * (ball.y + 1)) / 1800 - 1))
  }
  result(bounces >= 20 && maxDrift < 1e-6 && ball.vx === 1 && ball.angularVelocity === 3, `落球反弹 ${bounces} 次，机械能最大偏差 ${(100 * maxDrift).toFixed(6)}%，切向速度与自旋保持`)
  gravity.clear()

  const world = await native()
  world.add({ ...floor, friction: 0.5 })
  const slide = world.add({ ...circle, y: -1, vx: 10, vy: 6, friction: 0.5 })
  tick(world, 1, '摩擦')
  result(slide.vx >= 7 - 1e-9 && slide.vx < 10 && Number.isFinite(slide.angularVelocity) && slide.angularVelocity !== 0, `摩擦 SI：水平速度 10 → ${slide.vx.toFixed(4)}，角速度 ${slide.angularVelocity.toFixed(4)}`)
  world.clear()

  const balls = [-2, 0, 2].map(x => world.add({ ...circle, x, vx: x === -2 ? 60 : 0, restitution: 1 }))
  tick(world, 1, '弹性传递')
  let px = 0
  let py = 0
  let energy = 0
  for (const b of balls) {
    px += b.vx
    py += b.vy
    energy += (b.vx ** 2 + b.vy ** 2 + 0.5 * b.angularVelocity ** 2) / 2
  }
  const momentumError = Math.hypot(px - 60, py)
  const energyError = Math.abs(energy - 1800)
  const outgoing = balls[2]!.vx
  result(Math.abs(outgoing - 60) < 1e-8 && momentumError < 1e-8 && energyError < 1e-7, `三球弹性 SI：末球速度 ${outgoing.toFixed(4)}，动量误差 ${momentumError.toExponential(2)}，动能误差 ${energyError.toExponential(2)}`)
  world.clear()

  // 首轮右侧尚有间隙，左侧推出后须在同一步识别新接触。
  world.add({ ...circle, x: -1, mass: 0 })
  const squeezed = world.add({ ...circle, vx: 1 })
  world.add({ ...circle, x: 2.8, mass: 0 })
  tick(world, 1, '挤压')
  result(squeezed.x > 0.7 && squeezed.x <= 0.800001 && squeezed.vx <= 0, `挤压新增接触 SI：位置 ${squeezed.x.toFixed(6)}，速度 ${squeezed.vx.toFixed(4)}`)
  world.clear()

  const pivot = world.add({ ...circle, mass: 0 })
  const tether = world.add({ ...circle, x: -12, vx: -4 })
  const rope = world.addJoint(pivot, tether, { type: 'rope', length: 9 })
  tick(world, 0, '绳索关节')
  const distance = Math.hypot(tether.x - pivot.x, tether.y - pivot.y)
  check(world.removeJoint(rope), '移除绳索关节')
  tick(world, 1, '移除关节')
  result(Math.abs(distance - 9) < 1e-8, `关节回退：距离 12 → ${distance.toFixed(4)}，移除后 SI 0 → 1`)
  world.clear()

  world.add({ ...floor, x: 10, y: 0, width: 0.5, height: 30, angle: 0.2 })
  const bullet = world.add({ ...circle, bullet: true, vx: 1200, restitution: 1 })
  tick(world, 0, '子弹 CCD')
  check(world.remove(bullet), '移除子弹')
  world.add({ ...circle, vx: 60 })
  tick(world, 1, '移除子弹')
  result(bullet.x < 10 && bullet.vx < 0, `子弹 CCD 回退：墙前位置 ${bullet.x.toFixed(3)}，反弹速度 ${bullet.vx.toFixed(3)}，移除后 SI 0 → 1`)
  world.clear()

  const sleep = await native({ sleep: { delay: 2 * dt } })
  const resting = sleep.add(circle)
  for (let i = 0; i < 3; i++) {
    tick(sleep, 0, '休眠')
  }
  check(resting.sleeping === true, '静止 3 步后未休眠')
  sleep.setVelocity(resting, 60, 0)
  tick(sleep, 0, '唤醒')
  result(!resting.sleeping && resting.x === 1, `休眠回退：静止 3 步后唤醒，单步位移 ${resting.x}，SI 0`)
  sleep.clear()

  const phases: string[] = []
  let sensor: ReturnType<WasmWorld2D['add']>
  let moving: ReturnType<WasmWorld2D['add']>
  const listener = await native({
    onContact(phase, a, b) {
      check(a === sensor && b === moving, `传感器 ${phase} 对象不匹配`)
      phases.push(phase)
    },
  })
  sensor = listener.add({ ...circle, radius: 8, sensor: true, mass: 0 })
  moving = listener.add({ ...circle, vx: 60 })
  tick(listener, 0, '进入传感器')
  tick(listener, 0, '停留传感器')
  listener.move(sensor, 40, 0)
  tick(listener, 0, '离开传感器')
  result(phases.join(',') === 'begin,stay,end' && moving.x === 3 && moving.vx === 60, `监听回退：传感器 ${phases.length} 次回调 ${phases.join(' → ')}，位移 ${moving.x}，SI 0`)
  listener.clear()

  const anchor = world.add({ ...circle, vx: 60 })
  for (let round = 1; round <= 10; round++) {
    const peer = await native({ gravityX: -36 })
    const other = peer.add({ ...circle, x: -10 })
    tick(peer, 1, '独立世界')
    tick(world, 1, '常驻世界')
    check(anchor.x === round && Math.abs(other.x + 10.005) < 1e-9, `第 ${round} 次实例串扰`)
    peer.advance(dt / 2)
    peer.clear()
    const fresh = peer.add({ ...circle, vx: 60 })
    peer.advance(dt / 2)
    check(!peer.remove(other) && fresh.x === 0 && peer.stats.steps === 0, `第 ${round} 次重建遗留状态`)
    peer.clear()
  }
  world.clear()
  report('双世界交错 10 次：独立实例、旧句柄与半步余量隔离通过')
}
