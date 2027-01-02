import type { SpatialBody3D, Vehicle3D, Wheel3D } from '@wevu/pixijs'
import { createVehicleWorld3D } from '@wevu/pixijs'
import { expectError, expectType } from 'tsd'

const world = createVehicleWorld3D({ gravity: [0, -10, 0] })
const body = world.addHull({
  points: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  mass: 1,
  continuous: true,
})
const vehicle = world.addVehicle(body, { wheels: [{ mount: [0, 0, 0], steer: 1, handbrake: true }] })
expectType<Vehicle3D>(vehicle)
expectType<readonly Wheel3D[]>(vehicle.wheels)
expectType<SpatialBody3D | undefined>(vehicle.wheels[0]!.ground)
expectError(world.addVehicle(body, { wheels: [{ mount: [1, 2] }] }))
expectError(vehicle.setInput({ steering: 'left' }))
expectError((vehicle.wheels[0]!.center[1] = 1))
expectType<boolean>(world.removeVehicle(vehicle))
