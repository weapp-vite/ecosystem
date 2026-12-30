import type { createDenseWorld3D, RotatingWorldOptions3D } from '@wevu/pixijs/physics'

import type { createWasmDenseWorld3D } from '@wevu/pixijs/physics-wasm'

type World = ReturnType<typeof createDenseWorld3D> | ReturnType<typeof createWasmDenseWorld3D>
type Factory = (options: RotatingWorldOptions3D) => World
export function denseScene(count: number, create?: Factory): { world: World, bodies: ReturnType<World['add']>[], bounds: number[] }
export function benchDense3D(count: number, now: () => number, create?: Factory): Record<string, number>
