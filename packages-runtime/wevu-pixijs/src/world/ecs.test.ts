import { describe, expect, it } from 'vitest'
import { createEntityWorld, createPrefab } from './ecs'

interface Components {
  position: { x: number }
  speed: number
  visible: boolean
  inventory: Map<string, number>
  damage: (amount: number) => number
}

describe('Entity world', () => {
  it('composes prefabs without sharing mutable defaults or serializing non-JSON components', () => {
    const actor = createPrefab<Components>(() => ({ position: { x: 0 }, speed: 2, inventory: new Map() }))
    const hero = createPrefab<Components>(() => actor({ speed: 4, damage: amount => amount * 2 }))
    const world = createEntityWorld<Components>()
    const first = world.spawn('first', hero({ speed: 0 })).components
    const second = world.spawn('second', hero()).components
    first.position!.x = 10
    first.inventory!.set('key', 1)
    expect(first.speed).toBe(0)
    expect(first.damage!(3)).toBe(6)
    expect(second.position!.x).toBe(0)
    expect(second.inventory!.has('key')).toBe(false)
    expect(second.speed).toBe(4)
    expect(actor().speed).toBe(2)
  })

  it('runs typed multi-component queries and observes changes between systems', () => {
    const world = createEntityWorld<Components>()
    const moving = world.spawn('moving', { position: { x: 1 }, speed: 6, visible: false })
    const idle = world.spawn('idle', { position: { x: 5 } })
    const seen: string[] = []
    world.addSystem((entities, seconds) => {
      for (const { components } of entities.query('position', 'speed')) {
        components.position.x += components.speed * seconds
      }
      entities.set('idle', 'speed', 0)
      entities.unset('moving', 'speed')
    })
    world.addSystem((entities) => {
      for (const entity of entities.query('speed')) {
        seen.push(entity.id)
      }
    })
    world.update(0.5)
    expect(moving.components.position!.x).toBe(4)
    expect(idle.components.position!.x).toBe(5)
    expect(seen).toEqual(['idle'])
    expect([...world.query('visible')]).toEqual([moving])
    expect(world.unset('moving', 'speed')).toBe(false)
  })

  it('skips removed entities and defers replacements, but checks components at visit time', () => {
    const world = createEntityWorld<Components>()
    const first = world.spawn('first', { speed: 1 })
    const removed = world.spawn('later', { speed: 2 })
    world.spawn('changed', { speed: 3 })
    const added = world.spawn('added', {})
    const query = world.query('speed')
    expect(query.next().value).toBe(first)
    expect(world.remove('later')).toBe(true)
    const replacement = world.spawn('later', { speed: 4 })
    removed.components.speed = 5
    world.unset('changed', 'speed')
    world.set('added', 'speed', 0)
    expect([...query]).toEqual([added])
    expect([...world.query('speed')]).toEqual([first, added, replacement])
    expect(world.get('later')!.components.speed).toBe(4)
  })

  it('rejects duplicate and invalid IDs without losing data and isolates component dictionaries', () => {
    const world = createEntityWorld<Record<string, number>>()
    const defaults = { lives: 3 }
    const actor = world.spawn('__proto__', defaults)
    expect(() => world.spawn('__proto__', {})).toThrow(/duplicate/i)
    expect(() => world.spawn(' ', {})).toThrow(/empty/)
    expect([...world.query('constructor')]).toEqual([])
    world.set('__proto__', '__proto__', 7)
    world.unset('__proto__', 'lives')
    expect([...world.query('__proto__')]).toEqual([actor])
    expect(defaults.lives).toBe(3)
    world.remove('__proto__')
    expect(world.remove('__proto__')).toBe(false)
    expect(world.get('__proto__')).toBeUndefined()
    expect(() => world.set('__proto__', 'lives', 1)).toThrow(/unknown/i)
  })

  it('cancels registrations immediately and starts new registrations on the next frame', () => {
    const world = createEntityWorld<Components>()
    const calls: string[] = []
    const record = () => calls.push('worker')
    let cancel: () => void
    const stop = world.addSystem(() => {
      calls.push('start')
      stop()
      cancel()
      world.addSystem(record)
    })
    cancel = world.addSystem(record)
    world.addSystem(record)
    world.update(0)
    expect(calls).toEqual(['start', 'worker'])
    cancel()
    world.update(1)
    expect(calls).toEqual(['start', 'worker', 'worker', 'worker'])
  })

  it('recovers after a rejected nested update; clear keeps systems while disposal stops the frame', () => {
    const world = createEntityWorld<Components>()
    const calls: number[] = []
    const stop = world.addSystem((entities) => {
      entities.spawn('old', {})
      entities.update(0)
    })
    world.addSystem((entities, seconds) => {
      calls.push(seconds)
      entities.dispose()
    })
    world.addSystem(() => calls.push(-1))
    expect(() => world.update(Infinity)).toThrow(RangeError)
    expect(() => world.update(-1)).toThrow(RangeError)
    expect(() => world.update(0)).toThrow(/re-enter/)
    expect(world.get('old')!.id).toBe('old')
    stop()
    world.clear()
    world.spawn('old', {})
    world.update(0.25)
    expect(calls).toEqual([0.25])
    world.dispose()
    expect([...world.query()]).toEqual([])
    expect(() => world.spawn('new', {})).toThrow(/disposed/)
    expect(() => world.addSystem(() => calls.push(1))).toThrow(/disposed/)
    expect(() => world.update(0)).toThrow(/disposed/)
  })
})
