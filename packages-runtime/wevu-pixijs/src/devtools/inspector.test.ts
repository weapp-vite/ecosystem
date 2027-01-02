import type { DebugField, DebugNode } from './inspector'
import { describe, expect, it } from 'vitest'
import { createSceneInspector } from './inspector'

function actor(id: string) {
  const state = { x: 0, score: 5 }
  const x: DebugField = {
    key: 'x',
    label: '位置',
    min: -10,
    max: 10,
    step: 1,
    read: () => state.x,
    write(value) { state.x = value },
  }
  const score: DebugField = { key: 'score', label: '得分', min: 0, max: 100, step: 1, read: () => state.score }
  const node: DebugNode = { id, label: id, fields: [x, score] }
  return { state, node, x }
}

describe('scene inspector', () => {
  it('shows parent-first rows but picks by reverse draw order and keeps selection on a miss', () => {
    const inspector = createSceneInspector([
      { id: 'orb', label: '球', parent: 'ship', hit: x => x > 0 },
      { id: 'sky', label: '天' },
      { id: 'ship', label: '船', parent: 'world', hit: (x, y) => x > 0 && y > 0 },
      { id: 'sun', label: '日', parent: 'world' },
      { id: 'world', label: '世界' },
    ])
    expect(inspector.pick(1, 1)).toBe('ship')
    expect(inspector.pick(-1, 1)).toBeUndefined()
    expect(inspector.tree()).toEqual([
      { id: 'sky', label: '天', depth: 0, selected: false },
      { id: 'world', label: '世界', depth: 0, selected: false },
      { id: 'ship', label: '船', depth: 1, selected: true },
      { id: 'orb', label: '球', depth: 2, selected: false },
      { id: 'sun', label: '日', depth: 1, selected: false },
    ])
    expect(inspector.pick(1, 0)).toBe('orb')
    expect(() => inspector.pick(1, Infinity)).toThrow(RangeError)
    expect(() => inspector.select('missing')).toThrow(RangeError)
    expect(inspector.selected).toBe('orb')
  })

  it('walks deep scenes without using the JS call stack', () => {
    const chain = Array.from({ length: 15000 }, (_, i) => ({ id: String(i), label: '关节', parent: i ? String(i - 1) : undefined }))
    expect(createSceneInspector(chain).tree()[14999]?.depth).toBe(14999)
  })

  it('rejects invalid replacements without losing the current selection or history', () => {
    const { node, x, state } = actor('a')
    const inspector = createSceneInspector([node])
    inspector.select('a')
    inspector.set('x', 2)
    const child = { id: 'b', label: 'b', parent: 'a' }
    for (const nodes of [
      [node, node],
      [child],
      [child, { ...node, parent: 'b' }, { id: 'root', label: 'root' }],
      [{ ...node, fields: [x, x] }],
      [{ ...node, fields: [{ ...x, min: 11 }] }],
      [{ ...node, fields: [{ ...x, max: Infinity }] }],
      [{ ...node, fields: [{ ...x, step: 0 }] }],
    ]) {
      expect(() => inspector.replace(nodes)).toThrow(RangeError)
    }
    expect(inspector.selected).toBe('a')
    expect(inspector.undo()).toBe(true)
    expect(state.x).toBe(0)
  })

  it('edits only declared writable fields, without quantizing values or exposing callbacks', () => {
    const { state, node } = actor('a')
    const inspector = createSceneInspector([node])
    expect(() => inspector.set('x', 1)).toThrow(RangeError)
    inspector.select('a')
    for (const key of ['score', 'constructor', '__proto__']) {
      expect(() => inspector.set(key, 2)).toThrow(RangeError)
    }
    for (const value of [-11, 11, Number.NaN, Infinity]) {
      expect(() => inspector.set('x', value)).toThrow(RangeError)
    }
    expect(state).toEqual({ x: 0, score: 5 })
    expect(inspector.canUndo).toBe(false)
    inspector.set('x', 2.5)
    state.score++
    expect(inspector.fields()).toEqual([
      { key: 'x', label: '位置', value: 2.5, min: -10, max: 10, step: 1, writable: true },
      { key: 'score', label: '得分', value: 6, min: 0, max: 100, step: 1, writable: false },
    ])
    state.x = Number.NaN
    expect(() => inspector.fields()).toThrow(RangeError)
    expect(() => inspector.set('x', 0)).toThrow(RangeError)
  })

  it('restores bounded edit pairs across game ticks and branches only on a real edit', () => {
    const a = actor('a')
    const b = actor('b')
    const inspector = createSceneInspector([a.node, b.node], 2)
    inspector.select('a')
    inspector.set('x', -10)
    a.state.x = 3
    inspector.set('x', 10)
    inspector.select('b')
    inspector.set('x', 4)
    a.state.x = 8
    b.state.score++
    expect(inspector.undo()).toBe(true)
    expect(b.state).toEqual({ x: 0, score: 6 })
    expect(inspector.undo()).toBe(true)
    expect(inspector.selected).toBe('a')
    expect(a.state.x).toBe(3)
    expect(inspector.undo()).toBe(false)
    inspector.set('x', 3)
    expect(inspector.redo()).toBe(true)
    expect(a.state.x).toBe(10)
    inspector.set('x', 7)
    expect(inspector.redo()).toBe(false)
    expect(b.state.x).toBe(0)
  })

  it('keeps stable edits but drops stale node and field bindings from both stacks', () => {
    const a = actor('a')
    const b = actor('b')
    const next = actor('b')
    const inspector = createSceneInspector([a.node, b.node])
    inspector.select('a')
    inspector.set('x', 2)
    inspector.select('b')
    inspector.set('x', 4)
    inspector.set('x', 5)
    inspector.undo()
    inspector.replace([next.node, a.node])
    expect(inspector.selected).toBe('b')
    expect(inspector.fields()[0]?.value).toBe(0)
    expect(inspector.canRedo).toBe(false)
    expect(inspector.undo()).toBe(true)
    expect(a.state.x).toBe(0)
    expect(b.state.x).toBe(4)
    expect(next.state.x).toBe(0)
    const fields = [next.x]
    const node = { ...next.node, fields }
    inspector.replace([node])
    expect(inspector.selected).toBeUndefined()
    expect(inspector.canRedo).toBe(false)
    inspector.select('b')
    inspector.set('x', 3)
    fields[0] = b.x
    inspector.replace([node])
    expect(inspector.undo()).toBe(false)
    expect(inspector.fields()[0]?.value).toBe(4)
  })

  it('prevents game callbacks from replacing the graph midway through an edit', () => {
    const { node, x, state } = actor('a')
    const inspector = createSceneInspector([node])
    inspector.select('a')
    const write = x.write
    x.write = () => inspector.replace([])
    expect(() => inspector.set('x', 2)).toThrow('re-enter')
    expect(inspector.canUndo).toBe(false)
    x.write = write
    inspector.set('x', 4)
    expect(state.x).toBe(4)
  })

  it('leaves a failed replay retryable and releases bindings permanently on disposal', () => {
    const { x, node, state } = actor('a')
    let locked = false
    x.write = (value) => {
      if (locked) {
        throw new Error('locked')
      }
      state.x = value
    }
    const inspector = createSceneInspector([node])
    inspector.select('a')
    inspector.set('x', 2)
    locked = true
    expect(() => inspector.undo()).toThrow('locked')
    locked = false
    expect(inspector.undo()).toBe(true)
    expect(state.x).toBe(0)
    inspector.dispose()
    inspector.dispose()
    expect(inspector.redo()).toBe(false)
    expect(inspector.selected).toBeUndefined()
    expect(inspector.fields()).toEqual([])
    expect(inspector.tree()).toEqual([])
    expect(() => inspector.replace([node])).toThrow('disposed')
  })
})
