import type {
  CharacterOptions3D,
  FollowCamera3D,
  GltfCharacterOptions3D,
  RaycastWheelOptions3D,
  Walker3D,
  WheelOptions3D,
} from '@wevu/pixijs'
import { createCharacterController3D, createCharacterWorld3D, createRaycastWheel3D, createVehicleWorld3D } from '@wevu/pixijs'
import { expectError, expectType } from 'tsd'

const world = createCharacterWorld3D({ step: 1 / 120 })
const options: CharacterOptions3D = { position: [0, 1, 0], radius: 0.4, halfLength: 0.6 }
const actor = world.addCharacter({ ...options, stepHeight: 0.35 })
expectType<Walker3D>(actor)
expectType<FollowCamera3D>(world.createCamera(actor, { distance: 4.5 }))
expectError(actor.setInput({ x: 'walk' }))
expectError((actor.position[0] = 3))
expectError(world.createCamera(createCharacterController3D(options)))
declare const animation: GltfCharacterOptions3D
expectError(world.addCharacter(animation))
const chassis = createVehicleWorld3D()
const wheel: WheelOptions3D = { mount: [0, 0, 0], powered: true }
const body = chassis.addHull({
  points: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
})
chassis.addVehicle(body, { wheels: [wheel] })
declare const probe: RaycastWheelOptions3D
createRaycastWheel3D(probe)
