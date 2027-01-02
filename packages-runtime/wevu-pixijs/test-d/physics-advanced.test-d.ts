import type { ContinuousHit3D, SpatialBreak, SpatialJoint } from '@wevu/pixijs'
import { createAdvancedWorld3D } from '@wevu/pixijs'
import { expectError, expectType } from 'tsd'

const w = createAdvancedWorld3D({ continuous: true, softCollisions: true, maxImpacts: 6 })
const a = w.addHull({
  points: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  continuous: true,
})
const wall = w.addMesh({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2], continuous: true })
const j = w.addJoint(a, wall, { type: 'rope', length: 2, breakImpulse: 2 })
expectType<SpatialJoint>(j)
expectType<readonly SpatialBreak[]>(w.jointBreaks)
expectType<readonly ContinuousHit3D[]>(w.impacts)
expectType<number>(w.constraints.selfContacts)
w.addSoftBody({ positions: a.vertices, tetrahedra: [[0, 1, 2, 3]], radius: 0.05, selfCollision: true })
expectError(w.addJoint(a, wall, { type: 'spring', length: 1 }))
expectError(w.addJoint(a, wall, { type: 'hinge', axisA: [1, 0] }))
expectError((j.broken = true))
