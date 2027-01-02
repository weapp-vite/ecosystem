import type { BehaviorNode } from './behavior'
import { describe, expect, it } from 'vitest'
import { createBehaviorTree, selectTarget } from './behavior'

describe('behavior tree', () => {
  it('resumes a sequence at its running action and starts over after either terminal result', () => {
    const tree = createBehaviorTree<{ ready: boolean, done: boolean }>({
      type: 'sequence',
      children: [
        { type: 'condition', test: actor => actor.ready },
        { type: 'action', run: actor => actor.done ? 'success' : 'running' },
      ],
    })
    const actor = { ready: true, done: false }
    expect(tree.tick(actor, 0)).toBe('running')
    actor.ready = false
    actor.done = true
    expect(tree.tick(actor, 0)).toBe('success')
    expect(tree.tick(actor, 0)).toBe('failure')
    actor.ready = true
    expect(tree.tick(actor, 0)).toBe('success')
  })

  it('preempts a nested running branch, rechecks the guard and resets only live actions', () => {
    const events: string[] = []
    const tree = createBehaviorTree<boolean>({
      type: 'selector',
      children: [
        {
          type: 'guard',
          test: alarm => alarm,
          child: { type: 'action', run: () => 'running', abort: alarm => events.push(`stop chase ${alarm}`) },
        },
        {
          type: 'sequence',
          children: [
            { type: 'wait', seconds: 1 },
            { type: 'action', run: () => 'running', abort: alarm => events.push(`stop patrol ${alarm}`) },
          ],
        },
      ],
    })
    expect(tree.tick(false, 1)).toBe('running')
    expect(tree.tick(true, 0)).toBe('running')
    expect(events).toEqual(['stop patrol false'])
    tree.tick(true, 0)
    tree.tick(false, 0.5)
    tree.reset()
    expect(events).toEqual(['stop patrol false', 'stop chase true'])
    tree.tick(false, 0.5)
    tree.tick(false, 0.5)
    tree.reset()
    tree.reset()
    expect(events).toEqual(['stop patrol false', 'stop chase true', 'stop patrol false'])
  })

  it('distinguishes a successful priority override from an action failing naturally', () => {
    let aborted = 0
    const tree = createBehaviorTree<'run' | 'stop' | 'fail'>({
      type: 'selector',
      children: [
        { type: 'condition', test: mode => mode === 'stop' },
        { type: 'action', run: mode => mode === 'fail' ? 'failure' : 'running', abort: () => { aborted++ } },
      ],
    })
    tree.tick('run', 0)
    expect(tree.tick('stop', 0)).toBe('success')
    expect(aborted).toBe(1)
    tree.tick('run', 0)
    expect(tree.tick('fail', 0)).toBe('failure')
    tree.reset()
    expect(aborted).toBe(1)
  })

  it('shares one time budget across nested waits and isolates progress between instances', () => {
    const wait = { type: 'wait', seconds: 1 } as const
    const definition: BehaviorNode<number[]> = {
      type: 'sequence',
      children: [
        wait,
        { type: 'guard', test: () => true, child: wait },
        { type: 'action', run: (times, seconds) => {
          times.push(seconds)
          return 'success'
        } },
      ],
    }
    const a = createBehaviorTree(definition)
    const b = createBehaviorTree(definition)
    const times: number[] = []
    expect(a.tick(times, 1.25)).toBe('running')
    expect(b.tick(times, 1.75)).toBe('running')
    b.reset()
    expect(a.tick(times, 1)).toBe('success')
    expect(b.tick(times, 0.5)).toBe('running')
    expect(b.tick(times, 1.5)).toBe('success')
    expect(times).toEqual([0.25, 0])
  })

  it('rejects invalid durations without losing elapsed time and finishes on the last fractional frame', () => {
    expect(() => createBehaviorTree({ type: 'guard', test: () => false, child: { type: 'wait', seconds: -1 } })).toThrow(RangeError)
    const tree = createBehaviorTree({ type: 'wait', seconds: 1 })
    for (let i = 0; i < 119; i++) {
      expect(tree.tick(null, 1 / 120)).toBe('running')
    }
    for (const seconds of [-1, Number.NaN, Infinity]) {
      expect(() => tree.tick(null, seconds)).toThrow(RangeError)
    }
    expect(tree.tick(null, 1 / 120)).toBe('success')
  })
})

describe('target selection', () => {
  const self = { id: 'self', team: 'red', position: { x: 1, y: 1 } }
  const near = { id: 'b', team: 'blue', position: { x: 4, y: 5 }, health: 10 }
  const far = { ...near, id: 'a', position: { x: 7, y: 1 } }

  it('filters by identity, faction and activity before testing visibility and breaks distance ties by id', () => {
    const other = { ...near, id: 'a', position: { x: 1, y: 6 } }
    const ignored = [
      { ...near, id: self.id, position: self.position },
      { ...near, id: 'ally', team: self.team, position: self.position },
      { ...near, id: 'dead', active: false, position: self.position },
    ]
    const options = {
      range: 5,
      visible(from: typeof self.position, to: typeof self.position) {
        expect(from).toBe(self.position)
        expect(to).not.toBe(self.position)
        return true
      },
    }
    expect(selectTarget(self, [...ignored, near, other], options)).toBe(other)
    expect(selectTarget(self, [other, near], options)).toBe(other)
    expect(selectTarget(self, [near], { range: 4.99 })).toBeUndefined()
    expect(selectTarget(self, [far, near], { range: 6 })).toBe(near)
  })

  it('retains only a visible, active enemy inside the wider radius and immediately reacquires on loss', () => {
    const options = { range: 5, retainRange: 6, currentId: far.id }
    expect(selectTarget(self, [near, far], options)).toBe(far)
    expect(selectTarget(self, [far, near], { ...options, visible: (_, to) => to !== far.position })).toBe(near)
    const inactive = { ...far, active: false }
    expect(selectTarget(self, [inactive, near], options)).toBe(near)
    expect(selectTarget(self, [near, far], { range: 6, currentId: far.id })).toBe(far)
    expect(selectTarget(self, [near, far], { ...options, retainRange: 5.9 })).toBe(near)
    expect(selectTarget(self, [far], { ...options, currentId: near.id })).toBeUndefined()
  })

  it('rejects invalid ranges and non-finite positions instead of selecting an invalid target', () => {
    const invalid = { ...near, position: { x: Number.NaN, y: 1 } }
    expect(() => selectTarget(self, [invalid], { range: 1 })).toThrow(RangeError)
    for (const range of [-1, Infinity, Number.NaN]) {
      expect(() => selectTarget(self, [], { range })).toThrow(RangeError)
    }
    expect(() => selectTarget(self, [], { range: 1, retainRange: 0.5 })).toThrow(RangeError)
  })
})
