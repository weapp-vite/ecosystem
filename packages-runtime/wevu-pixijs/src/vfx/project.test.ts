import type { VfxFrame } from './project'
import { describe, expect, it } from 'vitest'
import { createVfxEditor, createVfxPlayer, readVfxProject } from '../vfx'

function source() {
  const key = { frame: 0, x: 10, y: 12, rate: 10, size: 4, angle: 0, spread: 20, gravity: 50, speed: 30, opacity: 1, ease: 'linear' }
  return {
    kind: 'wevu-vfx',
    version: 1,
    width: 96,
    height: 64,
    fps: 10,
    lastFrame: 30,
    seed: 27,
    loop: false,
    layers: [{
      id: 'arc',
      name: '星芒',
      enabled: true,
      blend: 'add',
      shape: 'star',
      start: 0,
      end: 20,
      life: 8,
      burst: 3,
      keys: [key, { ...key, frame: 10, x: 30 }],
      material: {
        nodes: [
          { id: 'color', x: 0, y: 0, kind: 'color', value: [1, 0.5, 0] },
          { id: 'age', x: 0, y: 0.5, kind: 'age' },
          { id: 'fade', x: 1, y: 0.5, kind: 'invert', input: 'age' },
          { id: 'size', x: 0, y: 1, kind: 'number', value: 1 },
        ],
        color: 'color',
        opacity: 'fade',
        scale: 'size',
      },
    }],
  }
}
const copy = (frame: VfxFrame) => frame.data.slice(0, frame.count * 8)

describe('game VFX authoring', () => {
  it('seeks backward identically, reuses one buffer and respects pause, terminal and looping frames', () => {
    const input = source()
    const player = createVfxPlayer(input)
    const initial = copy(player.frame)
    input.layers[0]!.keys[0]!.x = 90
    const data = player.frame.data
    expect(player.advance(0.4).frame).toBe(0)
    player.play()
    expect(player.advance(0.4).count).toBe(8)
    player.pause()
    const saved = copy(player.frame)
    expect(copy(player.advance(2))).toEqual(saved)
    expect(player.seek(30).count).toBe(0)
    expect(copy(player.seek(4))).toEqual(saved)
    expect(copy(player.seek(0))).toEqual(initial)
    expect(player.frame.data).toBe(data)
    player.play()
    expect(player.advance(10).frame).toBe(30)
    expect(player.playing).toBe(false)
    const looping = createVfxPlayer({ ...player.project, loop: true })
    looping.play()
    expect(copy(looping.advance(3.5))).toEqual(saved)
    expect(looping.playing).toBe(true)
  })

  it('keeps birth poses after key edits, supports shifting keys and round trips through JSON', () => {
    const edit = createVfxEditor(source())
    edit.seek(5)
    expect(edit.pose.x).toBeCloseTo(20)
    edit.key({ x: 67, size: 13, ease: 'hold' })
    expect(edit.preview.data[(edit.preview.count - 1) * 8]).toBe(67)
    edit.moveKey(6)
    expect(edit.frame).toBe(6)
    expect(edit.pose.size).toBe(13)
    edit.seek(7)
    expect(edit.pose.x).toBe(67)
    const run = createVfxPlayer(edit.exportScene())
    expect(copy(run.seek(7))).toEqual(copy(edit.preview))
    edit.seek(6)
    edit.deleteKey()
    expect(edit.pose.x).toBeCloseTo(22)
    edit.undo()
    expect(edit.keyed).toBe(true)
    expect(edit.pose.x).toBe(67)
    edit.redo()
    expect(edit.keyed).toBe(false)
  })

  it('does not share mutable state or perturb emitter identity when reordering and hiding layers', () => {
    const edit = createVfxEditor(source())
    edit.seek(4)
    const first = copy(edit.preview)
    edit.duplicate('twin')
    expect(edit.preview.data.slice(0, first.length)).toEqual(first)
    expect(copy(edit.preview).slice(first.length)).not.toEqual(first)
    edit.reorder(0)
    expect(copy(edit.preview).slice(first.length)).toEqual(first)
    edit.configure({ enabled: false })
    expect(copy(edit.preview)).toEqual(first)
    expect(edit.preview.batches[1]).toMatchObject({ id: 'arc', start: 0, count: 8 })
    edit.remove()
    expect(() => edit.remove()).toThrow()
    expect(edit.project.layers[0]!.id).toBe('arc')
  })

  it('material edits affect real samples, reject invalid edges atomically and keep redo intact', () => {
    const edit = createVfxEditor(source())
    edit.seek(2)
    expect(edit.preview.data[7]).toBe(0.75)
    edit.putNode({ id: 'half', kind: 'number', value: 0.5, x: 0.5, y: 0.5 })
    edit.connect('half', 'fade', 'input')
    expect(edit.preview.data[7]).toBe(0.5)
    edit.output('half', 'scale')
    expect(edit.preview.data[2]).toBe(2)
    edit.undo()
    const before = edit.exportScene()
    expect(() => edit.connect('fade', 'fade', 'input')).toThrow()
    expect(() => edit.output('half', 'color')).toThrow()
    expect(() => edit.removeNode('half')).toThrow()
    expect(() => edit.connect('half', 'size', 'b')).toThrow()
    expect(() => edit.importScene({ ...source(), version: 2 })).toThrow()
    expect(() => edit.duplicate('arc')).toThrow()
    expect(() => edit.key({ speed: -1 })).toThrow()
    expect(edit.exportScene()).toBe(before)
    expect(edit.redo()).toBe(true)
    expect(edit.preview.data[2]).toBe(2)
    edit.connect('age', 'fade', 'input')
    edit.output('size', 'scale')
    edit.removeNode('half')
    expect(edit.exportScene()).not.toContain('half')
  })

  it('rejects aggregate overflow and malformed timelines before exposing them to a renderer', () => {
    const project = source()
    const base = project.layers[0]!
    const layers = Array.from({ length: 3 }, (_, i) => ({ ...base, id: `l${i}`, end: 149, life: 150, keys: [{ ...base.keys[0], rate: 240 }] }))
    expect(() => readVfxProject({ ...project, lastFrame: 149, layers })).toThrow(/8192/)
    expect(() => readVfxProject({ ...project, seed: -1 })).toThrow()
    expect(() => readVfxProject({ ...project, width: Infinity })).toThrow()
    expect(() => readVfxProject({ ...project, layers: [{ ...base, blend: 'bad' }] })).toThrow()
    const editor = createVfxEditor(project)
    expect(() => editor.moveKey(4)).toThrow()
    editor.seek(10)
    expect(() => editor.moveKey(0)).toThrow()
    expect(editor.layer.keys.map(k => k.frame)).toEqual([0, 10])
  })
})
