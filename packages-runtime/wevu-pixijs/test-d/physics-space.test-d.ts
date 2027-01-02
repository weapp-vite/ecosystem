import type { SpatialBody3D, SpatialSoftBody } from '@wevu/pixijs'
import { createExtendedWorld3D } from '@wevu/pixijs'
import { expectError, expectType } from 'tsd'

const w = createExtendedWorld3D({ gravity: [0, -9.81, 0] })
const body = w.addHull({
  points: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
})
expectType<SpatialBody3D>(body)
expectType<readonly SpatialBody3D[]>(w.shatter(body, [1, 2, 3]))
expectType<SpatialSoftBody>(w.addSoftBody({ positions: body.vertices, tetrahedra: [[0, 1, 2, 3]], radius: 0.1 }))
expectError(w.impulse(body, [1, 2]))
expectError((body.velocity[0] = 1))
expectError(w.addMesh({ positions: [] }))
