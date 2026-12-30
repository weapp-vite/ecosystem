import type { SpatialPose } from './spatial'
import { describe, expect, it } from 'vitest'
import { createSpatialEditor, createSpatialView, sampleSpatialObject } from './spatial'

const brass = { baseColor: [1, 0.6, 0.2], metallic: 0.85, roughness: 0.3 } as const
const origin: SpatialPose = [0, 0, 0, 0, 0, 0, 1, 1, 1]

describe('spatial scene editor', () => {
  it('picks through a torus hole, respects rotated narrow geometry and chooses the nearest visible surface', () => {
    const editor = createSpatialEditor()
    const view = createSpatialView(editor, 384, 288)
    editor.add('core', 'sphere', brass, origin)
    editor.add('ring', 'ring', brass, [0, 0, 1, 0, 0, 0, 2, 2, 2])
    expect(view.pick(192, 144)?.index).toBe(0)
    expect(view.pick(247, 144)?.index).toBe(1)
    expect(view.pick(247, 89)).toBeNull()
    editor.add('hand', 'box', brass, [0, 0, -0.1, 0, 0, Math.PI / 2, 2.5, 0.1, 2])
    expect(view.pick(192, 144)?.index).toBe(2)
    expect(view.pick(212, 144)?.index).toBe(0)
    expect(view.pick(192, 102)?.depth).toBeCloseTo(4.1)
    editor.seek(30)
    editor.setKey([1, 0, 0, 0, 0, 0, 1, 1, 1])
    expect(view.pick(192, 144)?.index).toBe(0)
    editor.setCamera({ yaw: Math.PI / 2 })
    expect(view.pick(192, 144)?.index).toBe(2)
  })

  it('samples multi-turn Euler animation with independent scale, smooth and held segments and exact endpoints', () => {
    const editor = createSpatialEditor()
    editor.add('barrel', 'cylinder', brass, origin)
    editor.seek(10)
    const pose: SpatialPose = [1, 2, 3, 0.4, Math.PI * 4, 0.1, 3, 2, 1]
    editor.setKey(pose, 'hold')
    editor.seek(20)
    editor.setKey(origin)
    const sample = (frame: number) => sampleSpatialObject(editor.selected!, frame, [...origin])
    expect(sample(2.5)[0]).toBeCloseTo(0.15625)
    expect(sample(5)).toEqual([0.5, 1, 1.5, 0.2, Math.PI * 2, 0.05, 2, 1.5, 1])
    expect(sample(19.9)).toEqual(pose)
    expect(sample(20)).toEqual(origin)
    editor.seek(10)
    expect(editor.deleteKey()).toBe(true)
    expect(sample(10)).toEqual(origin)
    editor.seek(0)
    expect(editor.deleteKey()).toBe(false)
  })

  it('retimes selected keys as one edit without changing other tracks, poses or redo on conflict', () => {
    const e = createSpatialEditor()
    e.add('static', 'box', brass, origin)
    e.add('ring', 'ring', brass, origin)
    e.seek(45)
    e.setKey([3, 2, 1, 0, 0, 0, 1, 1, 1])
    e.add('orb', 'sphere', brass, origin)
    e.select(1, true)
    e.seek(12)
    e.setKey([1, 0, 0, 0, 0, 0, 1, 1, 1], 'hold')
    e.select(0, true)
    const original = e.exportScene()
    const objects = e.scene.objects
    expect(e.moveKey(60)).toBe(true)
    expect(e.frame).toBe(60)
    expect(e.scene.objects[0]).toBe(objects[0])
    expect(e.scene.objects[1]!.keys.map(k => k.frame)).toEqual([0, 45, 60])
    for (const i of [1, 2]) {
      expect(e.scene.objects[i]!.keys.at(-1)).toEqual({ ...objects[i]!.keys[1], frame: 60 })
    }
    const retimed = e.exportScene()
    expect(e.undo()).toBe(true)
    expect(e.exportScene()).toBe(original)
    expect(e.indices).toEqual([2, 1, 0])
    expect(e.frame).toBe(12)
    for (const target of [0, 12, 12.5, 45, 121]) {
      expect(e.moveKey(target)).toBe(false)
    }
    expect(e.exportScene()).toBe(original)
    expect(e.redo()).toBe(true)
    expect(e.exportScene()).toBe(retimed)
    expect(e.frame).toBe(60)
    e.seek(0)
    expect(e.moveKey(4)).toBe(false)
    e.seek(9)
    expect(e.moveKey(10)).toBe(false)
  })

  it('previews a drag at the picked depth, cancels without adding keys, and undoes the whole gesture once', () => {
    const editor = createSpatialEditor()
    const view = createSpatialView(editor, 384, 288)
    editor.add('box', 'box', brass, origin)
    editor.seek(17)
    const before = editor.scene
    view.begin(210, 144)
    view.move(220, 144)
    view.move(270, 144)
    expect(view.sample().meshes[0]!.position[0]).toBeCloseTo(60 * 4.5 / (144 * Math.sqrt(3)))
    expect(view.pick(270, 144)?.index).toBe(0)
    expect(view.pick(192, 144)).toBeNull()
    view.end(false)
    expect(editor.scene).toBe(before)
    expect(view.pick(192, 144)?.index).toBe(0)
    view.begin(210, 144)
    view.move(245, 164)
    view.move(270, 144)
    view.end()
    expect(editor.selected!.keys[1]!.frame).toBe(17)
    expect(view.pick(270, 144)?.depth).toBeCloseTo(4.5)
    editor.undo()
    expect(editor.scene).toBe(before)
    editor.redo()
    expect(view.pick(192, 144)).toBeNull()
    view.begin(10, 10)
    view.move(202, 10)
    view.end()
    expect(view.sample().camera.position[0]).toBeCloseTo(-5)
  })

  it('round trips lighting, camera and material, restoring multi-object edits and selection atomically', () => {
    const editor = createSpatialEditor()
    editor.add('orb', 'sphere', brass, origin)
    editor.add('stand', 'cylinder', brass, [1, 0, 0, 0, 0, 0, 2, 0.3, 2])
    editor.select(0, true)
    editor.setKey([2, 1, 0, 0, 0, 0, 1.5, 1, 1])
    expect(editor.scene.objects[1]!.keys[0]!.pose).toEqual([3, 1, 0, 0, 0, 0, 3, 0.3, 2])
    editor.setCamera({ pitch: 0.23, distance: 7 })
    editor.setLight({ intensity: 8, shadows: false })
    editor.setMaterial({ metallic: 0 })
    const copy = createSpatialEditor()
    copy.importScene(editor.exportScene())
    expect(copy.scene).toEqual(editor.scene)
    const scene = createSpatialView(copy, 320, 200).sample(false)
    expect(scene.meshes[1]!.material.metallic).toBe(0)
    expect(scene.directional!.color[0]).toBe(8)
    expect(scene.shadow).toBeUndefined()
    editor.seek(25)
    editor.remove()
    expect(editor.selected).toBeUndefined()
    editor.importScene(copy.exportScene())
    editor.undo()
    expect(editor.scene.objects).toEqual([])
    editor.undo()
    expect(editor.indices).toEqual([1, 0])
    expect(editor.frame).toBe(25)
    expect(editor.scene).toEqual(copy.scene)
  })

  it('rejects malformed or incompatible saves without destroying edits, playback position or redo', () => {
    const editor = createSpatialEditor()
    editor.add('ring', 'ring', brass, origin)
    editor.seek(9)
    editor.setMaterial({ roughness: 1 })
    editor.undo()
    const { scene, selected } = editor
    const key = selected!.keys[0]!
    const bad = [
      { version: 2 },
      { camera: { ...scene.camera, distance: 0 } },
      { light: { ...scene.light, intensity: null } },
      { objects: [selected, selected] },
      { objects: [{ ...selected, keys: [key, key] }] },
      { objects: [{ ...selected, keys: [{ ...key, frame: 5 }] }] },
      { objects: [{ ...selected, keys: [{ ...key, pose: [0, 0, 0, 0, 0, 0, 0, 1, 1] }] }] },
      { objects: [{ ...selected, material: { ...brass, baseColor: [1, -1, 0] } }] },
      { objects: [{ ...selected, shape: '__proto__' }] },
    ]
    expect(() => editor.importScene('{')).toThrow(SyntaxError)
    for (const patch of bad) {
      expect(() => editor.importScene(JSON.stringify({ ...scene, ...patch }))).toThrow(RangeError)
    }
    expect(editor.scene).toBe(scene)
    expect(editor.frame).toBe(9)
    expect(editor.selected).toBe(selected)
    expect(editor.redo()).toBe(true)
    expect(editor.selected!.material.roughness).toBe(1)
  })
})
