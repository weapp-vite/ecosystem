import type { IslandProject, IslandView } from '@wevu/pixijs/landscape'
import { createIslandEditor, createIslandRenderer, readIslandProject, terrainHeight } from '@wevu/pixijs/landscape'
import { expectError, expectType } from 'tsd'

declare const gl: WebGLRenderingContext
declare const view: IslandView
const editor = createIslandEditor()
const island = readIslandProject(editor.exportScene())
expectType<IslandProject>(island)
expectType<number | undefined>(terrainHeight(island.terrain, 1, 0))
expectType<number>(createIslandRenderer(gl).render(island, 1, view))
editor.sculpt([{ x: 0, z: 0 }], { mode: 'paint', radius: 1, paint: 'grass' })
editor.plant([{ x: 1, z: 0 }], { kind: 'broadleaf', radius: 1, density: 3 })
editor.water({ speed: 1.5 })
expectError(editor.climate({ weather: 'unknown' }))
expectError(island.terrain.heights[0] = 3)
expectError(editor.sculpt([], { mode: 'paint', radius: 2, paint: 'invalid' }))
