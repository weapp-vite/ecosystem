import type { BehaviorStatus } from '../world/behavior'
import type { BrainBindings } from './controller'
import type { DecisionNode } from './program'
import { expect, it } from 'vitest'
import { createBrain } from './controller'
import { createBrainEditor } from './editor'
import { readBrainProject } from './program'

const project = readBrainProject({
  kind: 'wevu-brain',
  version: 1,
  initial: 'idle',
  perception: { range: 6, fov: 90, memory: 2, decay: 2, switchMargin: 4 },
  states: [
    {
      id: 'idle',
      root: {
        id: 'loop',
        type: 'sequence',
        children: [
          { id: 'pause', type: 'wait', seconds: 0.5 },
          { id: 'walk', type: 'action', action: 'move' },
        ],
      },
    },
    {
      id: 'alert',
      root: {
        id: 'combat',
        type: 'selector',
        children: [
          { id: 'near', type: 'guard', test: 'close', child: { id: 'hit', type: 'action', action: 'hit' } },
          { id: 'chase', type: 'action', action: 'move' },
        ],
      },
    },
  ],
  edges: [
    { from: 'idle', when: 'seen', to: 'alert', after: 0.5 },
    { from: 'alert', when: 'safe', to: 'idle', after: 0 },
  ],
})
function game() {
  const log: string[] = []
  const bindings: BrainBindings<number> = {
    tests: { seen: v => v > 0, safe: v => v === 0, close: v => v >= 2 },
    enter: (_, s) => log.push(`in ${s}`),
    exit: (_, s) => log.push(`out ${s}`),
    actions: {
      move: {
        run(c, s) {
          log.push(`move ${c} ${s}`)
          return 'running'
        },
        abort: c => log.push(`abort ${c}`),
      },
      hit: {
        run() {
          log.push('hit')
          return 'success'
        },
      },
    },
  }
  return { bindings, log }
}
it('independent waits, transition interrupts, guard preemption and disposal are exact', () => {
  const { bindings, log } = game()
  const a = createBrain(project, bindings)
  const b = createBrain(project, bindings)
  a.tick(0, 0.25)
  a.tick(1, 0.5)
  expect(a.state).toBe('idle')
  expect(log).toEqual(['in idle', 'move 1 0.25'])
  a.tick(1, 0.1)
  expect(log.slice(2)).toEqual(['abort 1', 'out idle', 'in alert', 'move 1 0.1'])
  expect(a.lastEdge?.to).toBe('alert')
  expect(a.leaf).toBe('chase')
  a.tick(2, 0.1)
  expect(a.result).toBe('success')
  expect(a.interruptions).toBe(2)
  expect(log.slice(-2)).toEqual(['hit', 'abort 1'])
  b.tick(1, 0.1)
  expect(b.leaf).toBe('pause')
  a.tick(1, 0.1)
  a.dispose()
  a.dispose()
  expect(log.slice(-2)).toEqual(['abort 1', 'out alert'])
  expect(() => a.tick(0, 0)).toThrow()
  expect(b.state).toBe('idle')
})
it('first enabled transition wins and a cycle never chains within one tick', () => {
  const { bindings } = game()
  const ai = createBrain(
    readBrainProject({
      ...project,
      edges: [
        { from: '*', to: 'idle', when: 'close', after: 0 },
        { from: 'idle', to: 'alert', when: 'seen', after: 0 },
        { from: 'alert', to: 'idle', when: 'seen', after: 0 },
      ],
    }),
    bindings,
  )
  ai.tick(2, 1)
  expect(ai.state).toBe('idle')
  ai.tick(1, 0)
  expect(ai.state).toBe('alert')
  ai.tick(1, 0)
  expect(ai.state).toBe('idle')
})
it('validates before publishing edits and reproduces reordered behavior after import', () => {
  const { bindings } = game()
  const e = createBrainEditor(project, p => createBrain(p, bindings).dispose())
  e.initial('alert')
  e.moveChild('combat', 1, 0)
  const saved = e.exportScene()
  e.undo()
  expect(() => e.replace('hit', { id: 'hit', type: 'action', action: 'missing' })).toThrow()
  expect(() => e.edge(0, { from: 'missing', to: 'alert', when: 'seen', after: 0 })).toThrow()
  expect(() => e.insert('loop', 1, { type: 'wait', id: 'walk', seconds: 0 })).toThrow()
  expect(e.canRedo).toBe(true)
  function play(text: string): BehaviorStatus {
    return createBrain(readBrainProject(text), bindings).tick(2, 0.01)
  }
  expect(play(e.exportScene())).toBe('success')
  e.redo()
  expect(e.exportScene()).toBe(saved)
  expect(play(saved)).toBe('running')
  e.removeChild('combat', 0)
  expect(() => e.removeChild('combat', 0)).toThrow()
  expect(play(e.exportScene())).toBe('success')
})
it('isolates input, rejects cycles, sparse arrays and prototypes instead of invoking code', () => {
  const raw = JSON.parse(JSON.stringify(project))
  const copy = readBrainProject(raw)
  raw.states[0].root.children[0].seconds = 300
  expect(copy).toEqual(project)
  raw.states[0].root.children[1] = raw.states[0].root
  expect(() => readBrainProject(raw)).toThrow()
  const sparse = [...project.states]
  sparse.length += 1
  expect(() => readBrainProject({ ...project, states: sparse })).toThrow()
  const leaf: DecisionNode = { id: 'evil', type: 'action', action: 'toString' }
  const { bindings } = game()
  expect(() => createBrain(readBrainProject({ ...project, states: [{ id: 'idle', root: leaf }], edges: [] }), bindings)).toThrow()
})
