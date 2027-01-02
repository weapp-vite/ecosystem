import { describe, expect, it } from 'vitest'
import { createRigidWorld2D } from '../2d/rigidWorld'
import { createContactMonitor, hitDebugBody, inspectRigidBody } from './bodies'
import { createSceneInspector } from './inspector'

describe('debug rigid bodies', () => {
  it('picks in local box coordinates, edits through the world, and undoes one field without rewinding the other', () => {
    const world = createRigidWorld2D()
    const plank = world.add({ shape: 'box', x: 4, y: 5, width: 30, height: 2, angle: Math.PI / 2 })
    const ball = world.add({ shape: 'circle', x: 4, y: 5, radius: 3, mass: 0 })
    const tree = createSceneInspector([
      inspectRigidBody(world, plank, { id: 'plank', label: '板' }),
      inspectRigidBody(world, ball, { id: 'ball', label: '球', editable: false }),
    ])
    expect(tree.pick(4, 5)).toBe('ball')
    expect(() => tree.set('x', 9)).toThrow()
    expect(hitDebugBody(ball, 6.9, 7.9)).toBe(false)
    expect(tree.pick(5, 15)).toBe('plank')
    expect(tree.pick(14, 5)).toBeUndefined()
    tree.set('x', 12)
    world.move(plank, 12, 8)
    expect(tree.undo()).toBe(true)
    expect(plank).toMatchObject({ x: 4, y: 8 })
    tree.set('angle', 0)
    expect(tree.pick(14, 8)).toBe('plank')
    expect(world.query({ x: 13, y: 8, width: 1, height: 1 })).toContain(plank)
  })
  it('uses solver events, bounds history, removes active pairs, and stops only once for simultaneous contacts', () => {
    const breaks: number[] = []
    const log = createContactMonitor({ capacity: 2, onBreak: p => breaks.push(p.tick) })
    const world = createRigidWorld2D({ onContact: log.onContact })
    const moving = world.add({ shape: 'circle', x: 1, y: 0, radius: 2 })
    log.register('ball', moving)
    for (const [i, x] of [-1, 3].entries()) {
      log.register(`target${i}`, world.add({ shape: 'circle', x, y: 0, radius: 1, mass: 0, sensor: true }))
    }
    log.breakOn('ball')
    for (let i = 1; i <= 2; i++) {
      log.beginStep(i)
      world.advance(1 / 60)
    }
    expect(log.count).toBe(2)
    expect(breaks).toEqual([1])
    log.remove('target1')
    expect(log.count).toBe(1)
    world.move(moving, 15, 0)
    log.beginStep(3)
    world.advance(1 / 60)
    expect(log.count).toBe(0)
    expect(log.recent()[0]).toMatchObject({ phase: 'end', tick: 3 })
    world.move(moving, 1, 0)
    log.beginStep(4)
    world.advance(1 / 60)
    expect(log.recent().map(e => e.phase)).toEqual(['begin', 'end'])
    expect(breaks).toEqual([1, 4])
    log.remove('ball')
    expect(log.breakpoint).toBeUndefined()
  })
})
