import type { VfxFrame, VfxGraph, VfxKey, VfxProject } from '@wevu/pixijs/vfx'
import { compileVfxMaterial, createVfxEditor, createVfxPlayer, createVfxRenderer, readVfxProject } from '@wevu/pixijs/vfx'
import { expectError, expectType } from 'tsd'

declare const gl: WebGLRenderingContext
const scene = readVfxProject('{}')
expectType<VfxProject>(scene)
const editor = createVfxEditor(scene)
expectType<VfxKey>(editor.pose)
editor.key({ gravity: 12, ease: 'smooth' })
editor.connect('age', 'mix', 't')
editor.output('fade', 'opacity')
expectError(editor.key({ alpha: 1 }))
expectError(editor.configure({ shape: 'blob' }))
expectError(editor.connect('age', 'mix', 'missing'))
expectError(editor.output('fade', 'glsl'))
expectError(editor.project.layers[0]!.keys[0]!.x = 2)
const mat = compileVfxMaterial(editor.layer.material)
expectType<VfxGraph>(mat.graph)
const player = createVfxPlayer(editor.exportScene())
expectType<VfxFrame>(player.advance(0.1))
expectType<number>(createVfxRenderer(gl).render(player.frame))
