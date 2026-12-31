import type { createGridRigidWorld2D } from '@wevu/pixijs/physics'
import type { createWasmDenseWorld3D, DenseStepTimings, WasmWorldOptions } from '@wevu/pixijs/physics-wasm'
import { createPhysicsWasmLoader, createWasmRigidWorld2D } from '@wevu/pixijs/physics-wasm'
import { expectAssignable, expectError, expectType } from 'tsd'

declare const dense: ReturnType<typeof createWasmDenseWorld3D>
expectType<Float32Array<ArrayBuffer> | undefined>(dense.contactPoints(true))
expectType<void>(dense.setDynamics(-9.8, 0.8, 0.2))
expectError(dense.setDynamics(0, 0.5))
const timing: DenseStepTimings = { integrate: 0, solve: 0, pack: 0 }
expectType<number>(dense.advance(1 / 60, timing))
expectError(dense.advance(1 / 60, { solve: 0 }))
declare const load: () => Promise<{ instance: { exports: unknown } }>
declare const world: Awaited<ReturnType<typeof createWasmRigidWorld2D>>
expectType<WasmWorldOptions['load']>(createPhysicsWasmLoader(load))
expectType<WasmWorldOptions['load']>(createPhysicsWasmLoader(load, async () => ({ exports: {} }), 100))
expectError(createPhysicsWasmLoader(async () => 1))
expectError(createPhysicsWasmLoader(load, () => ({ exports: {} })))
expectError(createPhysicsWasmLoader(load, undefined, '5000'))
expectType<Promise<typeof world>>(createWasmRigidWorld2D({ load, fallback: false, cellSize: 9 }))
expectAssignable<ReturnType<typeof createGridRigidWorld2D>>(world)
expectType<'ts' | 'wasm'>(world.backend)
expectType<string | undefined>(world.fallbackReason)
expectType<number>(world.memoryBytes)
expectType<number>(world.sequentialSteps)
expectType<Promise<typeof world>>(createWasmRigidWorld2D({ load, solver: 'sequential' }))
expectError(createWasmRigidWorld2D({ load, solver: 'unknown' }))
expectError(world.backend = 'ts')
expectError(createWasmRigidWorld2D({}))
expectError(createWasmRigidWorld2D({ load: async () => 1 }))
