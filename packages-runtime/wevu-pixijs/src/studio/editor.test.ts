import { describe, expect, it } from 'vitest'
import { createSceneEditor, sampleStudioLayer } from './editor'

function project() {
  const e = createSceneEditor()
  e.add('太阳', 'disk', '#ff7342', [20, 40, 0, 1, 1])
  e.add('舷窗', 'block', '#bbeeff', [20, 40, Math.PI / 2, 2, 1])
  return e
}

describe('scene editor', () => {
  it('picks the uppermost transformed visible shape rather than its axis-aligned bounds', () => {
    const e = project()
    expect(e.pick(20, 74)).toBe(1)
    expect(e.pick(52, 40)).toBe(-1)
    e.style({ visible: false })
    expect(e.pick(20, 40)).toBe(0)
    e.undo()
    e.reorder(0)
    expect(e.selected?.name).toBe('舷窗')
    expect(e.pick(20, 40)).toBe(1)
    e.remove()
    e.undo()
    expect(e.selected?.name).toBe('舷窗')
    e.redo()
    expect(e.selected?.name).toBe('太阳')
  })

  it('seeks, retimes across keyframes and invalidates only the changed track', () => {
    const e = project()
    const sample = (at: number) => sampleStudioLayer(e.selected!, at, [0, 0, 0, 0, 0])
    e.setKey([0, 0, 0, 1, 1], 'linear')
    e.seek(40)
    e.setKey([40, 20, 2, 3, 0], 'hold')
    e.seek(80)
    e.setKey([90, 40, 3, 4, 1])
    expect(sample(20)).toEqual([20, 10, 1, 2, 0.5])
    expect(sample(76)[0]).toBe(40)
    expect(sample(80)[0]).toBe(90)
    expect(e.moveKey(40)).toBe(false)
    expect(e.moveKey(20)).toBe(true)
    expect(sample(30)[0]).toBe(90)
    expect(e.deleteKey()).toBe(true)
    expect(sample(20)[0]).toBe(20)
    e.undo()
    expect(sample(20)[0]).toBe(90)
    e.seek(0)
    expect(e.deleteKey()).toBe(false)
    e.setKey([0, 20, 0, 1, 1], 'smooth')
    expect(e.canRedo).toBe(false)
    expect(sample(5)[0]).toBeCloseTo(14.0625)
  })

  it('restores a project across sessions; invalid imports are atomic', () => {
    const source = project()
    const copy = createSceneEditor()
    copy.importScene(source.exportScene())
    expect(copy.scene).toEqual(source.scene)
    const first = source.scene.layers[0]!
    for (const layers of [
      [first, first],
      [{ ...first, keys: [] }],
      [{ ...first, shape: 'script' }],
      [{ ...first, keys: [{ ...first.keys[0], pose: [1, 2, 3, 0, 1] }] }],
      [{ ...first, keys: [first.keys[0], first.keys[0]] }],
    ]) {
      expect(() => copy.importScene(JSON.stringify({ ...source.scene, layers }))).toThrow()
      expect(copy.scene).toEqual(source.scene)
    }
    expect(() => copy.setKey([0, 0, Number.NaN, 1, 1])).toThrow()
    copy.undo()
    expect(copy.scene.layers).toHaveLength(0)
    copy.redo()
    expect(copy.exportScene()).toBe(source.exportScene())
  })
})
