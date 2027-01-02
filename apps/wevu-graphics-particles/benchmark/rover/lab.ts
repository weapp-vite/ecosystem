import type { WheelOptions3D } from '@wevu/pixijs'
import { createVehicleWorld3D } from '@wevu/pixijs'
import { box } from '../cosmos/lab.ts'

export const roads = ['柏油', '波浪路', '冰面', '跳台']
export const pedals = ['向前', '滑行', '制动', '倒车']
export const turns = ['左转', '回正', '右转']
export const advice = [
  '方向与踏板点按保持。可用测刹距对比柏油与冰面。',
  '左右起伏错开，观察同轴两轮的悬挂行程差。',
  '抓地力较低。切到柏油，用同一速度比较刹停距离。',
  '直行加速冲上跳台。离地时轮胎会空转，落地后重新获得抓地力。',
]
const wheels: WheelOptions3D[] = Array.from({ length: 4 }, (_, i) => ({
  mount: [i % 2 ? 0.89 : -0.89, 0, i < 2 ? 1.17 : -1.17],
  steer: i < 2 ? 1 : 0,
  handbrake: i >= 2,
  radius: 0.34,
  restLength: 0.39,
  travel: 0.24,
}))
function height(mode: number, z: number, right: boolean) {
  if (mode === 1) {
    const t = Math.max(0, z - (right ? 7 : 5))
    return (right ? 0.18 : 0.24) * (1 - Math.cos(t * 0.79))
  }
  if (mode === 3) {
    if (z <= 20) {
      return 0.018 * Math.max(0, z - 10) ** 2
    }
    if (z < 30) {
      return 0.9 * (1 + Math.cos(((z - 20) * Math.PI) / 10))
    }
  }
  return 0
}
function lane(mode: number) {
  const positions: number[] = []
  const indices: number[] = []
  const road = Array.from({ length: 281 }, (_, i) => {
    const z = i - 40
    const left = height(mode, z, false)
    const right = height(mode, z, true)
    positions.push(-6, left, z, 6, right, z)
    const k = 2 * i
    if (i) {
      indices.push(k - 2, k, k - 1, k - 1, k, k + 1)
    }
    return { z, left, right }
  })
  return { road, positions, indices }
}
export function createDrive(mode: number) {
  if (!Number.isInteger(mode) || mode < 0 || mode >= roads.length) {
    throw new RangeError('Unknown test lane')
  }
  const world = createVehicleWorld3D({ step: 1 / 120 })
  const { positions, indices, road } = lane(mode)
  world.addMesh({ positions, indices, friction: mode === 2 ? 0.22 : 1.05 })
  const points = box(1).map(([x, y, z]) => [0.82 * x, 0.22 * y, 1.7 * z] as const)
  const chassis = world.addHull({ points, position: [0, 0.73, 0], mass: 1100, friction: 0.65 })
  const vehicle = world.addVehicle(chassis, { wheels, maxSteering: 0.43, maxSpeed: 28 })
  let pedal = 0
  let turn = 1
  let stopped = ''
  let braking = false
  let brakeStart = 0
  let brakeSpeed = 0
  let distance = 0
  let still = 0
  let air = 0
  let maxAir = 0
  let landings = 0
  let split = 0
  let skids = 0
  function apply() {
    vehicle.setInput({ steering: turn - 1, throttle: pedal === 0 ? 1 : pedal === 3 ? -1 : 0, brake: pedal === 2 ? 1 : 0 })
  }
  function reset() {
    world.reset()
    turn = 1
    pedal = 0
    stopped = ''
    braking = false
    distance = still = brakeSpeed = brakeStart = air = maxAir = landings = split = skids = 0
    apply()
  }
  function select(key: 'gear' | 'turn', value: number) {
    if (!Number.isInteger(value) || value < 0 || value >= (key === 'gear' ? pedals : turns).length) {
      throw new RangeError('Invalid drive selection')
    }
    if (stopped) {
      return
    }
    braking = false
    distance = still = brakeStart = brakeSpeed = 0
    if (key === 'gear') {
      pedal = value
    }
    else {
      turn = value
    }
    apply()
  }
  function brakeTest() {
    if (mode !== 0 && mode !== 2) {
      throw new Error('Choose asphalt or ice')
    }
    reset()
    braking = true
  }
  reset()
  function step() {
    if (stopped) {
      return
    }
    world.step()
    const [x, y, z] = chassis.position
    const w = vehicle.wheels
    split = Math.max(split, Math.abs(w[0]!.compression - w[1]!.compression))
    if (vehicle.grounded === 0) {
      air++
      maxAir = Math.max(maxAir, air)
    }
    else {
      if (air >= 3) {
        landings++
      }
      air = 0
    }
    if (w.some(t => t.skid)) {
      skids++
    }
    if (braking) {
      if (pedal === 0 && vehicle.speed >= 8) {
        brakeStart = z
        brakeSpeed = vehicle.speed
        pedal = 2
        apply()
      }
      if (pedal === 2) {
        // 车头回弹会让速度短暂过零，按最远位置量距，持续稳定 0.1 秒再结束。
        distance = Math.max(distance, z - brakeStart)
        still = Math.abs(vehicle.speed) < 0.01 ? still + 1 : 0
        if (still >= 12) {
          stopped = '刹停'
        }
      }
    }
    if (Math.abs(x) > 5.9 || y < -2) {
      stopped = '驶离路面'
    }
    else if (z >= 208 || z < -28) {
      stopped = '到达终点'
    }
    else if (chassis.axes[1]![1] < 0) {
      stopped = '翻车'
    }
  }
  function steps(n: number) {
    for (let i = 0; i < n && !stopped; i++) {
      step()
    }
  }
  function decimal(value: number, places: number) {
    const text = value.toFixed(places)
    return text.startsWith('-') && Number(text) === 0 ? text.slice(1) : text
  }
  function report() {
    const [x, y, z] = chassis.position
    const speed = vehicle.speed
    const status
      = stopped
        || (braking
          ? pedal === 2
            ? '制动中'
            : '加速至 8 m/s'
          : !world.tick
              ? '待起步'
              : air
                ? '腾空'
                : vehicle.wheels.some(w => w.skid)
                  ? '轮胎打滑'
                  : pedals[pedal]!)
    return {
      mode,
      pedal,
      turn,
      tick: world.tick,
      stopped,
      status,
      speed,
      x,
      y,
      z,
      grounded: vehicle.grounded,
      split,
      air,
      maxAir,
      landings,
      skids,
      braking,
      brakeSpeed,
      distance,
      kmh: decimal(speed * 3.6, 1),
      position: `${decimal(z, 1)} m`,
      seconds: `${(world.tick / 120).toFixed(1)} s`,
      metric: braking
        ? pedal === 2
          ? `${brakeSpeed.toFixed(2)} m/s 起刹 · ${distance.toFixed(2)} m`
          : '加速至 8 m/s 自动制动'
        : mode === 1
          ? `前轮最大行程差 ${(split * 100).toFixed(1)} cm`
          : mode === 3
            ? `最长离地 ${(maxAir / 120).toFixed(2)} s · 着地 ${landings} 次`
            : `横移 ${decimal(x, 2)} m · 打滑 ${skids} 步`,
      tires: vehicle.wheels.map((w, i) => ({
        name: ['左前', '右前', '左后', '右后'][i],
        percent: Math.round((w.compression / 0.24) * 100),
        state: !world.tick ? '待测' : !w.grounded ? '离地' : w.skid ? '打滑' : `${(100 * w.compression).toFixed(1)} cm`,
      })),
    }
  }
  return {
    mode,
    world,
    vehicle,
    road,
    step,
    steps,
    select,
    reset,
    brakeTest,
    report,
    get stopped() {
      return stopped
    },
    dispose: world.dispose,
  }
}
