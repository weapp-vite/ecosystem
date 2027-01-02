import type { Polygon, PolygonBody2D } from '@wevu/pixijs/physics-ext'
import { createExtendedWorld, fracturePolygon2D } from '@wevu/pixijs/physics-ext'
import { expectError, expectType } from 'tsd'

const world = createExtendedWorld({ step: 1 / 120, gravity: [0, 10, 0] })
declare const vertices: Polygon
const body = world.addPolygon({ vertices, mass: 4, breakImpulse: 30 })
expectType<PolygonBody2D>(body)
expectType<PolygonBody2D[]>(fracturePolygon2D(body, [0, 0], 5))
const water = world.addFluid({ positions: [[1, 2, 0]], radius: 0.3, smoothingRadius: 1 })
expectType<number>(water.densities[0])
expectType<number>(world.advance(1 / 60))
expectType<boolean>(world.removeParticles(water))
expectError(world.addPolygon({ vertices, velocity: [1, 2, 3] }))
expectError(water.advance(1 / 60))
expectError(world.addFluid({ positions: [[1, 2, 0]], smoothingRadius: 1 }))
