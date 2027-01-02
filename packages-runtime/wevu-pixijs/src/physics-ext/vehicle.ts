import type { AdvancedWorldOptions3D } from './advanced'
import type { SpatialBody3D, SpatialState } from './spatialBody'
import type { DriveState, Wheel3D, WheelOptions3D } from './tire'
import { dot, set } from '../3d/rigidMath'
import { advancedSpace } from './advanced'
import { coefficient, xyz } from './spatialBody'
import { createTireSolver, createWheel, positive, unload, wheelPose } from './tire'

export interface VehicleOptions3D {
  wheels: readonly WheelOptions3D[]
  /** 每个驱动轮与制动轮的最大力矩，单位 N·m。 */
  engineTorque?: number
  brakeTorque?: number
  /** 达到该轮缘速度时不再输出同向驱动力，不直接限制车身速度。 */
  maxSpeed?: number
  /** 最大转角与转向速率，单位 rad、rad/s。 */
  maxSteering?: number
  steeringRate?: number
  rollingResistance?: number
}
export interface VehicleInput3D {
  /** 油门和方向为 -1 到 1；负油门倒车，正方向转向局部 +X。 */
  throttle?: number
  steering?: number
  /** 制动和手刹为 0 到 1。手刹只影响配置 handbrake 的车轮。 */
  brake?: number
  handbrake?: number
}
export interface Vehicle3D {
  readonly chassis: SpatialBody3D
  readonly wheels: readonly Wheel3D[]
  readonly active: boolean
  /** 车体局部 +Z 方向的有符号速度，单位 m/s。 */
  readonly speed: number
  readonly grounded: number
  /** 替换全部输入，省略的操作归零；持续到下次设置或世界重置。 */
  setInput: (input: VehicleInput3D) => void
}
function control(n: number, min: number) {
  if (!Number.isFinite(n) || n < min || n > 1) {
    throw new RangeError('Invalid vehicle input')
  }
  return n
}
function rig(chassis: SpatialState, options: VehicleOptions3D) {
  const count = options.wheels.length
  if (!count || !chassis.inverse || chassis.parent) {
    throw new RangeError('Expected wheels and a dynamic, non-fragment chassis')
  }
  const wheels = options.wheels.map(w => createWheel(w, chassis.mass / count))
  const steerLimit = coefficient(options.maxSteering ?? 0.52, Math.PI / 2)
  const rate = positive(options.steeringRate ?? 2.8)
  const drive: DriveState = {
    steering: 0,
    throttle: 0,
    brake: 0,
    handbrake: 0,
    torque: coefficient(options.engineTorque ?? (chassis.mass * 2.4) / count),
    brakeTorque: coefficient(options.brakeTorque ?? (chassis.mass * 4.8) / count),
    maxSpeed: positive(options.maxSpeed ?? 34),
    resistance: coefficient(options.rollingResistance ?? 0.015),
  }
  let target = 0
  let active = true
  const vehicle: Vehicle3D = {
    chassis,
    wheels,
    get active() {
      return active
    },
    get speed() {
      return dot(chassis.velocity, chassis.axes[2])
    },
    get grounded() {
      let n = 0
      for (const w of wheels) {
        if (w.grounded) {
          n++
        }
      }
      return n
    },
    setInput(input) {
      if (!active) {
        throw new Error('Vehicle is detached')
      }
      const throttle = control(input.throttle ?? 0, -1)
      const steering = control(input.steering ?? 0, -1)
      const brake = control(input.brake ?? 0, 0)
      const handbrake = control(input.handbrake ?? 0, 0)
      drive.throttle = throttle
      target = steerLimit * steering
      drive.brake = brake
      drive.handbrake = handbrake
    },
  }
  function reset(live: boolean) {
    active = live
    target = drive.steering = drive.throttle = drive.brake = drive.handbrake = 0
    for (const w of wheels) {
      unload(w)
      w.angularSpeed = w.spin = w.steering = 0
      wheelPose(w, chassis)
    }
  }
  reset(true)
  return {
    vehicle,
    chassis,
    wheels,
    drive,
    reset,
    steer(dt: number) {
      drive.steering += Math.max(-rate * dt, Math.min(rate * dt, target - drive.steering))
    },
  }
}
/** 使用三维世界的时钟与接触求解器；车辆不拥有底盘和路面刚体。 */
export function createVehicleWorld3D(options: AdvancedWorldOptions3D = {}) {
  const rigs = new Map<SpatialState, ReturnType<typeof rig>>()
  const solve = createTireSolver()
  const opposite = xyz()
  const { world, member } = advancedSpace(options, {
    beforeMove(items, dt, disabled) {
      for (const r of rigs.values()) {
        if (!r.vehicle.active) {
          continue
        }
        r.steer(dt)
        for (const w of r.wheels) {
          solve(w, r.chassis, r.drive, r.wheels.length, items, dt, disabled)
        }
      }
      for (const r of rigs.values()) {
        if (!r.vehicle.active) {
          continue
        }
        for (const w of r.wheels) {
          if (!w.ground || !w.normalForce) {
            continue
          }
          const j = w.impulse
          world.impulse(r.chassis, j, w.point)
          if (w.ground.inverse) {
            set(opposite, -j[0], -j[1], -j[2])
            world.impulse(w.ground, opposite, w.point)
          }
        }
      }
    },
    finish() {
      for (const r of rigs.values()) {
        if (r.vehicle.active) {
          for (const w of r.wheels) {
            wheelPose(w, r.chassis)
          }
        }
      }
    },
    detach(body, permanent) {
      const owner = rigs.get(body)
      if (owner) {
        owner.reset(false)
        if (permanent) {
          rigs.delete(body)
        }
      }
      for (const r of rigs.values()) {
        for (const w of r.wheels) {
          if (w.ground === body) {
            unload(w)
            wheelPose(w, r.chassis)
          }
        }
      }
    },
    reset() {
      for (const r of rigs.values()) {
        r.reset(true)
      }
    },
    clear() {
      for (const r of rigs.values()) {
        r.reset(false)
      }
      rigs.clear()
    },
  })
  return Object.assign(world, {
    addVehicle(body: SpatialBody3D, config: VehicleOptions3D): Vehicle3D {
      const chassis = member(body)
      if (rigs.has(chassis)) {
        throw new Error('Vehicle already attached')
      }
      const r = rig(chassis, config)
      rigs.set(chassis, r)
      return r.vehicle
    },
    removeVehicle(vehicle: Vehicle3D) {
      const chassis = vehicle.chassis as SpatialState
      const r = rigs.get(chassis)
      if (!r || r.vehicle !== vehicle) {
        return false
      }
      r.reset(false)
      return rigs.delete(chassis)
    },
  })
}
