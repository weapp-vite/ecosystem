import type { Awareness, BehaviorStatus, BrainBindings, BrainProject } from '@wevu/pixijs/ai'
import { createBrain, createBrainEditor, createPerception, createSquad, readBrainProject } from '@wevu/pixijs/ai'
import { createNavMesh } from '@wevu/pixijs/world'
import { expectError, expectType } from 'tsd'

declare const bindings: BrainBindings<{ hp: number }>
const spec = readBrainProject('{}')
expectType<BrainProject>(spec)
const ai = createBrain(spec, bindings)
expectType<BehaviorStatus>(ai.tick({ hp: 3 }, 0.1))
expectError(ai.tick({ hp: false }, 0.1))
expectError(createBrainEditor(spec).tune({ speed: 1 }))
const vision = createPerception(spec.perception)
expectType<readonly Awareness[]>(vision.contacts)
const team = createSquad(createNavMesh(6, 6), [{ id: 'one', position: { x: 1, y: 1 }, speed: 2, radius: 0.25 }])
expectType<boolean>(team.rally({ x: 3, y: 3 }, 0, 1, 'column'))
expectError(team.rally({ x: 1, y: 1 }, 0, 1, 'queue'))
